# 31209 — fix(adapter-pg): evict connection on failed close or unsettled query_timeout (v7, Asadshah7950)

**What it changes.** `PgTransaction` marks the connection as unsafe when a `COMMIT`/`ROLLBACK` fails, or when a statement fails with `pg`'s client-side `Query read timeout` (or `pg` still has an active query). On close, an unsafe connection is released with an error so `pg-pool` destroys it. A successful top-level `COMMIT`/`ROLLBACK` clears the mark.

**Safety.** `pg.ts` and unit tests with a fake query function. Clean.

**Checks.**
1. #31144 is open, filed by someone else, with a precise walk-through; a third party measured it on v7 at 4c3db4a on 2026-11-29 and found this, #30915 and #30947 each fix the COMMIT-timeout variant.
2. Bug is in v7: `close()` releases without an error when `runningStatements` is 0 (`origin/v7:packages/adapter-pg/src/pg.ts`, `PgTransaction.close`), and `query_timeout` has already brought that count to 0.
3. Right layer.
4. Tests would fail without the change. Not executed; needs CI.
6. Partial. `@prisma/adapter-neon` has the same `close()` (`neon.ts`, `NeonTransaction.close`), and its Pool is a port of node-postgres, so the same path probably applies there. None of the three competing pull requests touches Neon.
7. Not applicable.

**Concerns.** It relies on two `pg` internals: the private `activeQuery` field, and the exact message `'Query read timeout'`. A `pg` upgrade can change either silently. #30947's rule is simpler and does not depend on internals: any error not reported by the server marks the connection.

**Overlap.** Same bug as #30915 (issue #30914) and #30947 (issue #30946). Both of those conflict with current v7, which since moved release into `close()`; this one is mergeable. One should land and the other two be closed with thanks. My lean is #30947's rule ported onto current v7, or this pull request with the internals replaced by that rule. Also related, different bug: #29468, #29979, #30930 (serialising queries in a transaction), #30413 on 7.9.x.

**Mechanical.** DCO passes. CI never approved.

**Verdict: Approve CI and review**, as part of choosing one of the three. Waiting on us since 2026-11-25.
