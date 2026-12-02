# #30947 fix(adapter-pg): discard the connection when a transaction query fails with a non-server error

Base `v7`, author `Kyte4`, opened 2026-11-04, signed off.

**What it changes.** `PgTransaction` remembers the first error inside the transaction that did not come from the PostgreSQL server (for example node-postgres's `Query read timeout`) and passes it to `client.release(err)`. pg-pool then destroys the connection instead of returning it to the pool while it may still be inside the transaction. Server errors (duplicate key, serialization failure, `statement_timeout`) keep the connection as before.

**Safety.** Adapter source, an export from `errors.ts`, and unit tests with a mocked connection. Nothing addressed to a reviewer.

**Checks.**
1. Issue #30946 is open, filed by the author. The same bug is reported independently in #30914 and #31144 (both by `sohel-shekh-9spl`).
2. Bug still present: `origin/v7:packages/adapter-pg/src/pg.ts` `PgTransaction.close()` releases with an error only while `runningStatements > 0`. After `query_timeout` the promise has rejected, so the counter is back to 0 and `close()` calls `release()` with no error, although the statement may still be running on the server and the transaction is still open.
3. Right layer: yes. The adapter decides whether its connection is safe to reuse, and a client-side error is exactly the case where it cannot know.
4. Test: six unit tests; the author reports they fail with the `release()` change reverted, and a manual run against PostgreSQL 17 shows `idle in transaction` before and a clean pool after. Not executed, needs CI.
6. Same mistake elsewhere: `origin/v7:packages/adapter-neon/src/neon.ts:179-186` (`NeonTransaction.close()`) has the same shape and is not covered. The author flagged this and left it out. It should be fixed in the same PR.
7. Not applicable.

**Other points.** Conflicts with `v7`: #29954 replaced the two `release()` calls with one `close()`. The rebase is small: in `close()`, release with the remembered error when there is one. Maintainers can push.

**Overlap.** Four open PRs fix this bug:
- #30915 tracks whether a `COMMIT`/`ROLLBACK` statement resolved, by matching the SQL with a regular expression. It misses a timed-out ordinary statement followed by a clean `ROLLBACK` that pg drops.
- #31209 (newest, already on current `v7`) combines both ideas but depends on pg's private `activeQuery` field and the exact message `Query read timeout`.
- #30413 (on `7.9.x`) destroys the connection after any database error, including server errors that leave the connection healthy. Its premise is wrong.

This one has the simplest and most general rule: any error the server did not report means we do not know the connection's state, so we drop it. It also covers a timed-out `COMMIT` or `ROLLBACK`, since those are client-side errors too.

**Verdict: Approve CI and review.** Carry this one for the cluster. Merge `v7` in and resolve `close()`, add the same change to `adapter-neon` (or ask the contributor), approve CI. Then close #30915 and #31209 in its favour.

**Draft reply:**
> Thank you for this, and for the reproduction against a real database. We'd like to merge it as the fix for this bug, since the rule (drop the connection after any error PostgreSQL didn't report) is the simplest and covers the timed-out COMMIT and ROLLBACK cases too. `adapter-neon` has the same `close()` and needs the same change; would you like to add it, or shall we? We'll also merge `v7` into your branch to resolve the conflict with #29954.
