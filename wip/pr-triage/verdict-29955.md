# #29955 fix(adapter-better-sqlite3): recover from failed transactions

Base `v7`, author `wehamed`, opened 2026-08-10, last push 2026-08-11, signed off.

**What it changes.** Two fixes in `packages/adapter-better-sqlite3/src/better-sqlite3.ts`. `rollback()` sends a best-effort `ROLLBACK` when SQLite still reports an open transaction (the failed-`COMMIT` case). `startTransaction()` releases the mutex when `BEGIN` throws. It also adds a new test file.

**Safety.** Source and a test that uses temporary SQLite files. Nothing addressed to a reviewer.

**Checks.**
1. Issue #29933 is open, filed by someone else: one `SQLITE_BUSY` at `COMMIT` breaks every later transaction.
2. Bug present on `v7`: `rollback()` only unlocks (`better-sqlite3.ts:159-163`), and `startTransaction()` never releases the mutex when `BEGIN` throws (lines 215-223).
3. `SevInf` (admin) reviewed it on 2026-08-11 and requested changes. After a failed `COMMIT` or `ROLLBACK` the connection's state is unknown, so a best-effort repair is not enough. He asked for the connection to be closed and re-created. The author has not replied or pushed since.
4. Tests: present. Not executed; CI never approved.

**Other points.** It conflicts with `v7`, which now has its own `better-sqlite3.test.ts`. #30911 (2026-10-30) fixes just the mutex leak when `BEGIN` throws (#30881). The failed-`COMMIT` half of #29933 has no other open PR in the queue.

**Verdict: Close.** It has been waiting on the contributor since 2026-08-11, more than three months after a maintainer asked for a different approach.

**Draft reply:**
> Thank you for this, and for the careful tests. On 2026-08-11 @SevInf asked for a different approach: after a failed `COMMIT` or `ROLLBACK` we can't be sure what state the connection is in, so the adapter should close and re-create it rather than try to repair it. Since then the mutex leak has been taken up in #30911. I'm closing this for now. If you'd like to rework the failed-`COMMIT` part along those lines, a reopened or new PR is very welcome.
