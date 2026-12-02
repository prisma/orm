# #30413 fix(adapter-pg): destroy pg connections after transaction database errors to prevent response leaking

Base `7.9.x`, author `AbhilashG12`, opened 2026-09-25, signed off.

**What it changes.** Any query error on a `PgQueryable` sets a flag. When a transaction ends with that flag set, the connection is released with an error, so `pg.Pool` destroys it instead of reusing it. Two mock-based unit tests.

**Safety.** Source and unit tests. Nothing addressed to a reviewer.

**Checks.**
1. Issue #30374 is open, filed by someone else. After a PostgreSQL error inside an interactive transaction, later queries on the client get other queries' results. The reporter could not narrow down the cause.
2. Root cause not shown. The PR says a server error such as a unique-key violation "goes out of sync" with the socket. An ordinary server error is a normal protocol reply: `pg` reads it and the connection stays usable, and the following `ROLLBACK` succeeds, as the issue confirms. The PR shows no evidence that the connection is out of sync.
3. Symptom only. Destroying the connection after every query error in a transaction would probably hide the reported effect, whatever the cause. It also costs a reconnect on every `P2002` in a transaction, and the real cause stays in place. A commenter on the issue suggests overlapping queries on one connection, which #29979 fixes.
4. Tests check only that `release()` gets an error. They do not reproduce the issue.

**Other points.** It targets `7.9.x`, which no longer takes changes. Prisma 7 fixes go to `v7`, and `pg.ts` there has changed since (#30995 added `close()` with `runningStatements`). Related open PRs destroy the connection only in specific cases: #30947 (non-server errors), #30915 (`COMMIT`/`ROLLBACK` that did not resolve) and #31209.

**Verdict: Close.** It is a symptom fix with no root cause, on a branch we no longer take. Waiting on us since 2026-09-25 (no team reply).

**Draft reply:**
> Thank you for this, and sorry for the slow reply. We're not going to take this approach. After an ordinary server error such as a unique-key violation, `pg` still has the connection in sync, so destroying it after every error in a transaction costs a reconnect each time without fixing what corrupts the responses in #30374. We haven't found that cause yet. If you can reproduce it at the adapter level, please share it on #30374. One process note: `7.9.x` no longer takes changes, and Prisma 7 fixes go to `v7`.
