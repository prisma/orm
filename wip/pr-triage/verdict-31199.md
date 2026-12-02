# 31199 — fix(adapter-pg): connect the shadow database pool to the shadow database (v7, cestercian)

**What it changes.** `connectToShadowDb` built the shadow pool with `{ ...config, database }`, but `pg` lets the connection string override `database`, so the "shadow" pool connected to the main database. A new `withDatabase` rewrites the connection string (URL path, `socket:` URLs, and `/path db` strings) as well. The pool is now ended before the temporary database is dropped.

**Safety.** `pg.ts` and its unit test. The test constructs pools but mocks `Pool.end` and `executeScript`; no network. Clean.

**Checks.**
1. #31196 is open and was filed by our team account (wmadden-electric). It names this exact fix and the test to write. The contributor said they would take it.
2. Bug is in v7: `origin/v7:packages/adapter-pg/src/pg.ts`, `connectToShadowDb`, `new pg.Pool({ ...this.config, database })`.
3. Right layer.
4. The `withDatabase` tests check what `pg` itself would connect to (`new pg.Client(config).connectionParameters`), so they would fail on the old code. The ordering test checks end before drop. Not executed; needs CI.
6. Only adapter-pg among the Postgres adapters implements `connectToShadowDb` on v7 (better-sqlite3, libsql and D1 do it their own way). Checked with `git grep`.
7. Not applicable.

Small notes for review: a multi-host URL (`postgresql://h1,h2/db`) that `new URL` cannot parse now throws a clear error instead of silently using the main database, which is the better outcome. The main connection `conn` opened in `connectToShadowDb` is never disposed; that is older than this change.

**Mechanical.** DCO passes. CI never approved. The contributor answered all three CodeRabbit findings in a second commit.

**Verdict: Approve CI and review.** Sound and asked for by the team. Waiting on us since 2026-11-25.
