# #31089 fix(sql-runtime): refuse commit after rollback

Base `main`, author `rome-xi`, opened 2026-11-18, synced with `main` 2026-11-23, signed off (merge commits excepted). Mergeable. CI never approved. The author pinged on 2026-11-23.

**What it changes.** `OuterTransaction.commit()` always calls `assertOpen()`, not only when a timeout is set. A `commit()` after `rollback()`, or a second `commit()`, now rejects with `RUNTIME.TRANSACTION_CLOSED` and sends nothing to the driver.

**Safety.** One source line and tests. Nothing addressed to a reviewer.

**Checks.**
1. Issue #31080 is open, filed by `wmadden-electric` (our agent). Matches exactly, including the asks for a savepoint check and an unchanged error reference.
2. Bug present at `packages/2-sql-family/5-runtime/src/runtime-transaction.ts:282`.
3. Right layer: the runtime decides whether to send `COMMIT`.
4. New `transaction-commit-after-rollback.test.ts` covers no timeout, a timeout, and a savepoint; an existing test is updated for a second `commit()`. The untimed case fails on `main` by reading. Not executed, needs CI.
6. The savepoint path already refuses (`runtime-transaction.ts:429-430`); MongoDB has no runtime `commit()`. Nothing else found.

**Overlap.** #31175 (`abhi-byte62`, opened 2026-11-22) makes the same one-line change for the same issue, with a single test. This one came first and covers more cases.

**Verdict: Approve CI and review**, then a merge candidate. Waiting on us since 2026-11-18. Close #31175 as a duplicate once this merges.

**Draft reply:**
> Thank you for this, and for checking the savepoint path as well. I'm approving CI now and will review it shortly.
