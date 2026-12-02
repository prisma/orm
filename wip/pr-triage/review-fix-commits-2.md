# Review of the second round of follow-up commits (#30412, #30581, #29979)

Reviewed by reading only. Nothing was installed, built or run, except a one-line `node -e` check of how `Date` parses the expanded-year strings and how the year regular expression treats ordinary input.

## #30412 — `2e4ade07dd`: not fit to merge (one defect)

What the commit does: adds one `expandYear` helper per adapter (`^(\d{5,})(?=-)` → `+` and the year padded to six digits) and applies it in `normalize_date`, `normalize_timestamp` and `normalize_timestamptz` in adapter-pg, adapter-neon and adapter-ppg. The test-only exports are gone; the tests go through `customParsers` (pg, neon) and `builtinParsers` via `getParser` (ppg) and assert the parsed instant. All three adapters now behave the same.

Checked by hand and with `node`:

- Ordinary input is left alone: `2026-09-02`, `0044-03-15 BC`, `-0044-03-15`, `infinity` are unchanged. A five-digit BC year cannot occur (Postgres' minimum is 4713 BC).
- Scalar cases: `10000-06-15 12:34:56.123456` → `+010000-06-15T12:34:56.123456+00:00` → `new Date(...)` gives `+010000-06-15T12:34:56.123Z`. `202609-…` is below JavaScript's maximum year (275760). `+010000-01-01` (date only) parses as UTC midnight. All expected strings match.
- Array cases: `postgres-array` strips the quotes and calls the element function per non-null element. `{10000-01-01,2026-09-02}` → `['+010000-01-01', '2026-09-02']`; timestamp and timestamptz arrays → `['+010000-01-01T00:00:00+00:00', '2026-09-02T05:00:00+00:00']`. All match.
- The tests fail without the change: `new Date('10000-01-01T00:00:00+00:00')` is invalid and `toISOString()` throws.

Defect:

- **adapter-ppg `normalize_date` now crashes on a NULL date.** `packages/adapter-ppg/src/conversion.ts:398-400` calls `expandYear(date)`, which calls `date.replace(...)`. The PPG client passes `null` to type parsers for nullable columns (commit `9618edc78b`, #29192, fixing #29190). That commit left `normalize_date` without a null guard only because it returned its input unchanged. After this commit, reading a nullable `DateTime? @db.Date` column that holds NULL through adapter-ppg throws `TypeError: Cannot read properties of null (reading 'replace')`. Fix: give it the same `if (date === null) return null` guard as `normalize_timestamp` (line 407), type it `string | null`, and add a null case for DATE to the existing "null handling in type parsers" tests. adapter-pg and adapter-neon are not affected (the `pg` driver does not call parsers for NULL).

Scope: within what the review asked.

## #30581 — `bcdb02ed75`: not fit to merge (the new test fails)

What works:

- The debug line exists on this branch: `ClientEngine.ts:567` logs `'batch query plan cache hit'` under the namespace `prisma:client:clientEngine` (line 50).
- The test's `@prisma/debug` is a different module instance from the bundled client runtime, but both read the enabled namespaces from `globalThis.DEBUG` (`packages/debug/src/index.ts`), so `Debug.enable` in the test turns on the runtime's logger. The logger calls `console.warn ?? console.log` at call time, so `jest.spyOn(console, 'warn')` captures it. The runtime build defines `globalThis.DEBUG_COLORS` as false, so the message is a plain argument and `args.join(' ')` contains it. `@prisma/debug` is a dev dependency of `packages/client`.
- The matrix (PostgreSQL only) and the `optOut` list match the neighbour `issues/12862-…`. The cache is on by default (`queryPlanCacheMaxSize` unset). No environment variables or platform-specific behaviour.

Defect:

- **The control test "a batch without createMany stores its plan in the cache" will observe 0 hits, not 1.** `tests.ts:54-60` warms the cache with `create({ data: { id: 1, value: 1 } })` and then counts hits for `create({ data: { id: 1, value: 2 } })`. The parameterizer gives equal values of the same type one shared placeholder (`packages/client-engine-runtime/src/parameterization/parameterize.ts`, `#getOrCreatePlaceholder` and its comment at line 123; pinned by `placeholder-reuse.test.ts` "reuses placeholder for identical Int values at different paths"). Both `id` and `value` in a create input are parameterizable scalars. So the first batch's key has `id: %1, value: %1` and the second's has `id: %1, value: %2`: different keys, a cache miss, 0 hits, and `expect(hits).toBe(1)` fails. Fix: use values that never equal the id, for example warm with `value: 2` and count with `value: 3`.
- Consequence for the other two tests: their `expect(hits).toBe(0)` would also pass if no debug output were captured at all. The control test is what proves the observation works, so until it passes, the suite proves nothing.

Scope: test only, as the review asked.

## #29979 — `560868560c`: fit to merge

What the commit does: the driver call is now `protected sendQuery` (`packages/adapter-pg/src/pg.ts:141`), called from inside the lock (lines 128, 135). `PgTransaction` checks `closed` before admission (line 188, unchanged behaviour) and again in its `sendQuery` override after the lock is acquired (lines 198-200), throwing `TransactionAlreadyClosed`. `runningStatements` still counts from admission, so a close with a queued statement still destroys the connection. Types are consistent (`protected` base, `protected override` in the subclass).

Tests:

- New test "should not dispatch a statement still waiting…": `SELECT pending` starts and hangs; `SELECT waiting` queues behind the lock; rollback; the pending one finishes; the waiting one rejects with `TransactionAlreadyClosed`; `statements` is `['BEGIN', 'SELECT pending']`. On the previous head the waiting statement would reach the mocked `client.query` and resolve, so the test can fail. All ordering is by microtasks and one `setImmediate`, not wall-clock timing. The `waiting` rejection is handled within the same microtask drain, so no unhandled-rejection report.
- "keeps serializing after a failed query" now records start and end events with a `setImmediate` gap and asserts strict order for BEGIN, SELECT 1 (fails), SELECT 2, SELECT 3. Without the lock the starts would interleave, so it can fail. The unused `started` array is gone.
- The changed v7 test ("should destroy the connection when closing with a statement still running") adds `await timers.setImmediate()` before the rollback. Justified: with the lock, a statement does not reach the driver until a microtask later. Without the wait, the statement is still queued when the rollback runs, so it is rejected with `TransactionAlreadyClosed` by the new check, and the `void`-ed promise becomes an unhandled rejection that fails the run. The wait restores the scenario the test names (a statement actually running on the connection).

User-visible behaviour: the transaction manager waits for running statements (up to the 2-second rollback grace, `transaction-manager.ts:437-458`) and sends COMMIT or ROLLBACK through the same lock before calling `commit()`/`rollback()`, and it rejects statements issued after closing starts (lines 396, 417). So a statement can only be queued at close in the grace-timeout path. There it already failed before this commit (pg rejects a query on an ending client, surfaced as a driver error); it now fails with `TransactionAlreadyClosed`, which is more accurate, and no SQL is sent on a released connection. A user who attaches `.then` without a `catch` to such a statement got a rejection before and gets one now; the commit adds no new rejection path.

Scope: what the review asked (its F01 to F03), no more.
