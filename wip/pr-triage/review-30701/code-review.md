# Code review: prisma/orm#30701

Range: `origin/v7...refs/review/pr-30701` (head `207038e54b`). Two files: `packages/adapter-better-sqlite3/src/better-sqlite3.ts`, new `packages/adapter-better-sqlite3/src/base-queries-during-transaction.test.ts`. Reviewed by reading only; nothing was run.

## Summary

Correct, minimal fix for a real isolation bug, copying the libsql adapter's locking. No defects found in the code. One release-notes item.

## What looks solid

- Every statement path on the base adapter now takes the lock and releases it in `finally` (PR head `better-sqlite3.ts:90-101`, `:108-136`, `:197-206`).
- `startTransaction` acquires outside the `try` and releases only in `catch`, so a successful transaction keeps the lock and a failed `BEGIN` does not leak it (`:223-234`). Same shape as libsql (`packages/adapter-libsql/src/libsql.ts:177-185`).
- `release()` comes before `onError` (which throws), so the throw cannot skip it.
- `async-mutex` 0.5.0 (the adapter's existing dependency) is FIFO and its releaser is idempotent, so a `rollback()` after a failed-`COMMIT` path cannot double-release.
- No re-entrancy: nothing in the adapter or the runtime calls a base-adapter method while holding the base lock. Savepoints go through the transaction's own lock (`:169-179`).
- `prisma migrate` on `v7` does not drive this adapter (`SchemaEngineWasm.setup` has no caller), so there is no migration-path deadlock risk.

## Findings

- **F01 (should fix, not code).** Behaviour change for users who query the outer client inside their own `$transaction` callback: the query now waits until the transaction times out instead of running inside it. Location: `better-sqlite3.ts:90-136`. Add a line to the release notes when this ships, stating the new behaviour and that it matches `@prisma/adapter-libsql`.
- **F02 (nit).** `nextTick` waits 20 ms, not a tick (`base-queries-during-transaction.test.ts:9`). Name it for what it does, for example `wait20ms` or `settle`. The assertion it serves is "still pending", so the timing cannot make the test pass wrongly.
- **F03 (nit).** The read test does not assert the read was pending before the rollback (`:59-68`). The value assertion is enough to catch the bug; adding the same pending check as the write test would make the two symmetric.

## Deferred (out of scope)

- Connection left inside a SQL transaction after a failed `COMMIT`/`ROLLBACK`, then released to base queries. Pre-existing, not worsened; belongs with #29955.

## Merge commit `207038e54b`

`git show 207038e54b --cc`: the only conflict hunk keeps v7's `#maxBindValues`, its constructor assignment and `getConnectionInfo()`, drops the contributor's `#mutex`, and keeps the contributor's locked `executeScript`. The merged file matches both intents. `git diff origin/v7 207038e54b --stat` shows only the two PR files. Correct.

DCO: the contributor's one commit `40eb253f72` has `Signed-off-by: santichausis <schausis@gmail.com>`, matching its author. The merge is signed off by willbot and Will Madden. The DCO check on the PR passes.

## Acceptance-criteria verification

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1 write not undone | **PASS** | Test `:41-57` asserts the base write is still pending after 20 ms and that the final rows are `['a', 'B-committed']`. On v7 the write runs at once inside the transaction (`v7 better-sqlite3.ts:88-98`), so `outsideWriteDone` is true and the rollback reverts it: both assertions fail without the change. |
| AC2 read isolated | **PASS** | Test `:59-68` expects `[['a']]`. On v7 the read runs at once and returns `'A-uncommitted'`: fails without the change. |
| AC3 script waits | **PASS** | Test `:79-95`; on v7 `exec` runs at once (`v7 :194-200`), so `scriptDone` is true and the rollback reverts it: fails without the change. |
| AC4 transaction queries run | **PASS** | Test `:70-77` runs an update, a read and `COMMIT` on the transaction and reads the committed value. Passes on v7 too; it is a guard against a self-deadlock, not a regression test for the bug. |
| AC5 lock released on failed BEGIN | **PASS** | Test `:97-116` makes `BEGIN` throw, then requires a base read to finish within 1 s. On v7 it passes too (base reads take no lock there), so it guards the new code: removing the new `release()` would make it time out, as the author says. |

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 5 | AC1–AC5 |

CI: the new file runs under root `pnpm vitest` (`vitest.config.ts` projects include `packages/*`; workflow `test-template.yml:575`). Checks were still pending when reviewed.
