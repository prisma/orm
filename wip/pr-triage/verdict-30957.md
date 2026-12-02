# #30957 fix(postgres): expose client and database preparation modes

Base `main`, author `aditya-rai-5`, opened 2026-11-06, last push 2026-11-28, signed off (merge commits excepted, which DCO skips). Mergeable. CI never approved. Review state: changes requested by `SevInf` (admin) on 2026-11-16.

**What it changes.** Adds `prepare: 'client' | 'database'` (default `'database'`) to `postgres()` and `postgresServerless()`. With `'client'` the SQL runtime still pre-lowers and reuses statements from `prepare()`, but sends them to the driver without a prepared-statement handle, so they run unnamed. For poolers that do not support database-level prepared statements.

**Safety.** Source, tests, README. Nothing addressed to a reviewer.

**Checks.**
1. Issue #30934 is open. Will asked for this exact API on #30936 (2026-11-03): rename to `prepare: "client" | "database"` and document what `"client"` means.
2. Real gap: today the Postgres driver only turns named statements off globally (`packages/3-targets/postgres/3-driver/src/postgres-driver.ts:94`, `:214`, `:226`).
3. Right layer after the rework: the runtime option lives in the SQL family runtime (`packages/2-sql-family/5-runtime/src/sql-runtime.ts`), not the framework.
4. Runtime-level test with a mocked driver checks no handle is sent in `'client'` mode, as `SevInf` asked. Not executed, needs CI.
6. MySQL's driver ignores the handle already (`packages/3-targets/mysql/1-mysql/3-driver/README.md`, line 19), and SQLite has no named statements, so Postgres is the only target that needs it.

**Review history.** `SevInf` asked (2026-11-16) for a driver-mock test instead of the low-level mocks, and called one type test low value. The author addressed both on 2026-11-19 and replied on each thread.

**Verdict: Blocked on us.** It needs `SevInf`'s re-review and CI approval. Waiting on us since 2026-11-19. An agent can approve CI and ask `SevInf` to look again.

**Draft reply:**
> Thank you for the rework. I'm approving CI and have asked for a second look at the changes you made after the review.
