# Code review: PR #31199 (base v7)

## Summary
Fixes a real bug where the shadow pool connected to the main database. Correct for common URL forms; one accepted form now throws after the temporary database is created, and the core path lacks a direct test.

## What looks solid
- URL rewrite keeps credentials, port and query string verbatim (`url.pathname` assignment does not re-serialize the search). Tests cover `p%40ss`, port, `application_name`, socket forms, empty string.
- Error message contains no connection string; the `URL` error is swallowed, not logged (head pg.ts:409).
- Pool closed before drop (head pg.ts:465-466), with a test that fails on the old order.
- DCO: both contributor commits carry `Signed-off-by: Cestercian <yashafaid@gmail.com>` matching the author; DCO check passes.

## Findings
- F01 (must fix): packages/adapter-pg/src/pg.ts head 401-409, 459-463. `postgresql://user:pass@/maindb?host=/var/run/postgresql` is accepted by `pg` (dummy-host retry) but `new URL` throws `ERR_INVALID_URL` (checked with Node's `URL` and pg-connection-string's `parse`). Because `withDatabase` runs after `CREATE DATABASE`, the call throws, leaves `prisma_migrate_shadow_db_<uuid>` behind and never disposes `conn`. On v7 this form "worked" (wrongly, on the main database). Fix: compute the shadow config before `CREATE DATABASE`, and handle the empty-host form (e.g. retry with a placeholder host, or parse with `pg-connection-string` and drop `connectionString`). Add a test.
- F02 (should fix): packages/adapter-pg/src/__tests__/pg.test.ts head 573-660. The helper is tested, but the only `connectToShadowDb` test uses a config object without a connection string. Reverting pg.ts:463 to `{ ...this.config, database }` would keep every test green. Add a test that calls `connectToShadowDb` on a factory built from a URL string and asserts `new pg.Client(shadow.underlyingDriver().options).connectionParameters.database` is the created name.
- F03 (should fix): pg.ts head 459-467. `conn`, the pool opened by `this.connect()`, is never disposed (pre-existing on v7 pg.ts:429-437). The PR edits this callback; add `await conn.dispose()` after the drop, and use `try/finally` so a failing `client.end()` still drops the database.
- F04 (nit): `withDatabase` is exported only for tests; it is not in `index.ts`, so harmless.

## Deferred
- Shadow adapter gets `undefined` options (no `onPoolError`, no `schema`) and its pool has no `error` listener (pre-existing, separate change).

## Acceptance criteria
| AC | Verdict | Detail |
| --- | --- | --- |
| AC1 | WEAK | Helper tests assert effective database; `connectToShadowDb` with a URL is untested (F02). |
| AC2 | PASS | Test asserts user, encoded password, host, port, application_name. `sslmode`/`options` kept by construction (verified with `URL`). |
| AC3 | PASS | Order test fails on v7's order. |
| AC4 | FAIL | Empty-host URL throws after CREATE (F01). |
