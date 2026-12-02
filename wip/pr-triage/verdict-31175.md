# #31175 fix(sql-runtime): assert open transaction state in commit() regardless of timeout

Author: abhi-byte62. Base: `main`. Opened 2026-11-22. No reply from the team yet.

## What it changes

`OuterTransaction.commit()` calls `assertOpen()` always, not only when the transaction has a timeout, so `commit()` after `rollback()` rejects with `RUNTIME.TRANSACTION_CLOSED`. One new test.

## Evidence

- **Issue real, open, matching.** #31080, opened by `wmadden-electric` (team), open.
- **Bug in current source.** `packages/2-sql-family/5-runtime/src/runtime-transaction.ts:282`: `if (this.timeout !== undefined) this.assertOpen();`.
- **Right layer.** Yes.
- **Duplicate.** #31089 by rome-xi (opened 2026-11-18, four days earlier, and pinged us on 2026-11-23) makes the identical one-line change to the same line. It is more complete:
  - It updates the existing test that pins the old behaviour. `test/transaction-activity.inside.test.ts:204` calls `await transaction.commit()` after the transaction ended and expects it to resolve; with this change it rejects, so that test fails in #31175, which does not touch it.
  - It adds cases for a timed transaction, for a savepoint, and for the activity not ending twice.
- **Safety.** One line and a test.

## Verdict: Close

Duplicate of #31089, which came first, makes the same change and updates the test this PR would break.

## Draft reply

Thank you for the fix; you found the right line. #31089 makes the same change and was opened a few days earlier, and it also updates an existing test (`transaction-activity.inside.test.ts`, which expects `commit()` after the transaction ends to resolve) that this PR would make fail. We are going ahead with #31089, so we will close this one. We would be glad to see more from you.
