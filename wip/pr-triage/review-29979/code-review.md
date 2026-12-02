# Code review: prisma/orm#29979

Range: `origin/v7...5aab413b27`. Spec: [spec.md](spec.md) (inferred). Reviewed by reading only; nothing was run.

## Summary

A small, correct fix in the right place. The merge with `v7` is resolved correctly and introduces no data-safety defect. Two should-fix items: re-check `closed` inside the lock, and make the failure test assert ordering.

## What looks solid

- Lock is resolve-only and released in `finally` (`packages/adapter-pg/src/pg.ts` lines 126–139 at head), so a failed query cannot poison later ones or deadlock the transaction.
- The pool path is untouched apart from one boolean check (lines 127–129, 286), so the normal pooled path pays nothing.
- The lock covers only the driver call. The user-defined type parser (lines 89–99) runs after release, so re-entrant queries cannot deadlock.
- No new dependency (the earlier #29468 used `async-mutex`).

## Merge resolution (`5aab413b27`)

`git show 5aab413b27 --cc`: `v7` had already made `performIO` `protected` for `PgTransaction`'s override; the resolution keeps `protected` and puts the contributor's lock body in it, with the driver call moved to `#performIO`. The override (lines 187–201) calls `super.performIO`, which goes through the lock. Both sides' tests are kept in full. Correct.

The resolver's doubt, a statement waiting in the lock when the transaction closes:

- It is counted in `runningStatements`, so `close()` (lines 209–224) calls `release(err)`.
- pg-pool 3.14.0 `_release` with an error calls `_remove`, which calls `client.end()` synchronously (`index.js` 384–399, 172–181); `end()` sets `_ending` at once (pg 8.22.0 `client.js` 735).
- When the waiting statement later reaches `client.query()`, pg rejects it on `_ending` without writing to the socket (`client.js` 707–711). The connection is destroyed, so it is never re-lent.
- Before the change, the same statement sat in pg's internal queue and failed with "Connection terminated". Same outcome.

So it is not a defect. It does rely on pg's private `_ending` behaviour instead of the adapter's own `closed` flag (F01). In practice the transaction manager waits for running statements and sends COMMIT/ROLLBACK through the same lock before calling `commit()`/`rollback()` (v7 `transaction-manager.ts` 446–459, 624–660), so close-with-a-queued-statement only happens after the 2-second rollback grace period or a failed COMMIT.

## Findings

### F01 — re-check `closed` after acquiring the lock (should fix)

- Location: `packages/adapter-pg/src/pg.ts` lines 187–201 and 126–139.
- Issue: `PgTransaction` checks `closed` before waiting in the lock. A statement admitted before close runs its `client.query()` after close. It is safe only because pg rejects queries on an ending client; the caller gets a generic driver error instead of `TransactionAlreadyClosed`.
- Suggestion: perform the closed check inside the lock, for example a protected hook the base calls after `await previous`, or move the check into a protected `#performIO` equivalent that `PgTransaction` overrides. Keep counting `runningStatements` from admission so close still destroys a busy connection. Add a test in the `PgTransaction` describe: first statement pending, second queued, `rollback()`, first settles, assert the second rejects with `TransactionAlreadyClosed` and `statements` has no second entry. (That test environment mocks `pg.Client.prototype.end`, so `_ending` is never set there and the gap is visible.)

### F02 — the failure test does not test serialization (should fix)

- Location: `packages/adapter-pg/src/__tests__/pg.test.ts` lines 228–244 at head.
- Issue: "keeps serializing after a failed query" passes with no lock at all; it asserts only that the second query resolves.
- Suggestion: use the tracking mock with a failing first call, and assert `maxInFlight() === 1` and the second query starts after the first settles.

### F03 — unused `started` array (nit)

- Location: `pg.test.ts` lines 176–184. Returned but never read. Remove it.

## Deferred

- adapter-neon transactions use a pg-derived client and may have the same overlap. Different package; separate issue.

## Already addressed

| Earlier finding | Status |
| --- | --- |
| aqrln: chain rejects every pending query with one error | Fixed in `a8ab7fefe3` (resolve-only lock) |
| aqrln: use `timers.setImmediate()` | Fixed in `a8ab7fefe3` |
| aqrln: unneeded type assertion in interpreter test | Fixed in `a8ab7fefe3` |

## Acceptance-criteria verification

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1: transaction queries never overlap | **PASS** | Lock at lines 130–138; test lines 192–209 counts concurrent calls with a `setImmediate` gap and asserts 1. Without the lock the three calls overlap and it reports 3, so it fails without the change. |
| AC2: pool stays concurrent | **PASS** | `serializeQueries = false` at line 286; test lines 211–226 asserts 3. Passes before and after: a guard, not a regression test. |
| AC3: failure does not block later queries | **WEAK** | Code is right (`finally { release() }`). Test proves the second query resolves, not that it waited (F02). |
| AC4: interpreter stays parallel | **PASS** | `query-interpreter.test.ts` new test asserts `maxInFlight === 3` for three join children. Pins current behaviour. |
| AC5: v7 close behaviour unchanged | **PASS** | All five v7 `PgTransaction` tests kept unchanged; reading them against the merged code, each still holds (the closed check still precedes any SQL; a hung statement still forces `release(err)`). Gap noted in F01. |

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 4 | AC1, AC2, AC4, AC5 |
| WEAK | 1 | AC3 |
