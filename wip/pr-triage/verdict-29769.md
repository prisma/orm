# #29769 fix(client): enforce transaction state guard on timeout rollback to guarantee atomicity

Base `v7`, author `namdamdoi68-oss`, opened 2026-07-23, last push 2026-07-31, signed off.

**What it changes.** In `bindTransaction` (`packages/driver-adapter-utils/src/binder.ts`), it queues every statement and closes the transaction on `commit()` or `rollback()`. After that it rejects statements with `TransactionAlreadyClosed`. No tests.

**Safety.** One source file. Nothing addressed to a reviewer.

**Checks.**
1. Issue #29762 is open, rated critical (partial commits after a timeout), and confirmed by three other users on MySQL and PostgreSQL.
2. The bug was real on `v7`.
3. Wrong layer. On adapters such as pg, the transaction manager sends `ROLLBACK` through `executeRaw` before it calls `rollback()`, so a guard set in `rollback()` comes too late. `kensac` showed this in #30650 and on the issue.
4. No test. The author's 2026-08-05 comment says "All CI tests pass cleanly", but CI never ran on this PR (the check rollup is empty).

**Superseded.** #30995 (merged into `v7` on 2026-11-13) makes the transaction manager mark the transaction as closing, wait for statements already running, and reject later ones on every adapter. It covers the timeout case and has tests in `transaction-manager-statements.test.ts`, for example "are rejected after a timeout and never reach the adapter". It is not released yet (the latest is 7.10.1).

**Verdict: Close, superseded by #30995.** Waiting on us since 2026-08-05.

**Draft reply:**
> Thank you for this, and sorry for the long wait. We fixed this in #30995, which is now on `v7`. The transaction manager stops statements once a transaction starts to close, for every adapter. A guard in the binder came too late, because the `ROLLBACK` goes out through `executeRaw` before `rollback()` runs. So I'm closing this one. The fix ships in the next Prisma 7 release.
