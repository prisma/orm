# #30650 fix(client-engine-runtime): refuse statements on a transaction once it starts closing

Base `v7`, author `kensac`, opened 2026-10-08, last push 2026-10-17. Real commits signed off.

**What it changes.** `TransactionManager.getTransaction` returns a wrapper whose `queryRaw` and `executeRaw` throw the matching `P2028` error once the transaction starts closing. Unit tests, and a PostgreSQL functional test for issue #29762 (a nested write that outlives a 1-second timeout).

**Safety.** Source, unit tests and a functional test. Nothing addressed to a reviewer.

**Checks.**
1. Issue #29762 is open and critical (a statement commits after the timeout's `ROLLBACK`), with confirmations on MySQL and PostgreSQL.
2. The bug was real on `v7`.
3. Right layer: yes, the transaction manager. The author showed why the binder-level guard in #29769 comes too late.
4. Tests: written to fail without the fix. Not executed; CI never approved.

**Superseded.** #30995 (merged into `v7` on 2026-11-13) takes the same approach and goes further. `getTransaction()` returns a handle the manager owns, closing marks the transaction first, statements already running are waited for, and nested transactions and the neon and mariadb adapters are covered. Its tests include "are rejected after a timeout and never reach the adapter". This PR now conflicts with `v7`. It is not released yet (the latest is 7.10.1).

**Verdict: Close, superseded by #30995.** Waiting on us since 2026-10-17.

**Draft reply:**
> Thank you for this. Your diagnosis was exactly right, and your note on #29762 about why the guard has to live in the transaction manager helped. #30995, now on `v7`, makes the same fix in the manager and also covers nested transactions and the neon and mariadb adapters, so I'm closing this as superseded. It ships in the next Prisma 7 release.
