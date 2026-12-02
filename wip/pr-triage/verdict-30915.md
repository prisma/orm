# #30915 fix(adapter-pg): destroy the connection when a transaction's COMMIT or ROLLBACK did not resolve

Base `v7`, author `RagedPanda`, opened 2026-10-30.

**What it changes.** `PgTransaction` matches `COMMIT`/`ROLLBACK`/`END`/`ABORT` statements with a regular expression and records whether the last one resolved. If it did not, `commit()`/`rollback()` release the client with an error so pg-pool destroys it.

**Safety.** Adapter source and unit tests. Nothing addressed to a reviewer. The body says an AI assistant helped; that is not a finding.

**Checks.**
1. Issue #30914 is open, filed by `sohel-shekh-9spl` (not the author). The same reporter filed #31144 with the same title.
2. Bug present: see #30947. `origin/v7:packages/adapter-pg/src/pg.ts` `PgTransaction.close()` releases cleanly once `runningStatements` is back to 0.
3. Right layer: yes.
4. Test: unit tests with a mocked connection. Not executed, needs CI.
6. Same mistake elsewhere: `adapter-neon` (`origin/v7:packages/adapter-neon/src/neon.ts:179-186`), which the author offered to do separately. Also, by keying on the SQL text, it misses an ordinary statement that timed out client-side and is still running when a clean `ROLLBACK` is queued, which #30946 describes.

**Mechanics.** DCO fails: the first commit `605e55aed` has no `Signed-off-by`. Conflicts with `v7` after #29954.

**Overlap.** #30947, #31209 and #30413 fix the same bug. #30947 uses a more general rule (any error the server did not report taints the connection) that covers this PR's cases and the one it misses.

**Verdict: Close, superseded by #30947.** The approach works for the cases it names, but #30947 covers them and more with less machinery. Waiting on us since 2026-10-30; nobody from the team has replied.

**Draft reply:**
> Thank you for this, and sorry for the slow reply. Three pull requests fix this same bug, and we're going ahead with #30947: it drops the connection after any error PostgreSQL itself didn't report, which covers a COMMIT or ROLLBACK that timed out and also a timed-out ordinary statement before a clean ROLLBACK. So I'm closing this one in its favour. Your list of equivalent statement forms and the savepoint case were useful in checking it. Thanks again.
