# Code review: prisma/orm#30957

Head d4f0184b8a. Reviewed by reading only; no code from the fork was run.

## Summary

A small, correct runtime change that omits the prepared-statement handle in `'client'` mode, wired into both Postgres facades with good tests. It leaves the option silently ignored on `supabase()`, fails the API-changes description check, and leaves ADR 210 and the agent skill out of date.

## What looks solid

- `preparedRequest` (`packages/2-sql-family/5-runtime/src/sql-runtime.ts:1406`) removes the duplicated request construction from the query and execute paths and is the single place the mode is read. All prepared paths (runtime, connection, transaction) go through `runPrepared*AgainstQueryable`, so they all honour it.
- Default stays `'database'` (`sql-runtime.ts:416`); no behaviour change for existing users.
- Tests assert whole shapes (`toEqual` on `{ params, hasHandle }` arrays) and cover repeated execution with different parameters.

## Findings

- **F01 (must fix): `supabase()` accepts `prepare` and ignores it.** Location: `packages/3-extensions/supabase/src/runtime/supabase.ts` lines 179-183 and 422-428. `SupabaseOptions` includes `PostgresOptionsBase` → `PostgresExecutionOptions`, which now has `prepare`; the runtimes are built from `toRuntimeOptions(options)` only. Suggestion: add `prepare` to `RuntimeExecutionOptions` and copy it in `toRuntimeOptions` (the mapped type then forces it), or pass `prepare: options.prepare` in Supabase too, and add a Supabase case to the facade test.
- **F02 (must fix): the "API changes named" check fails.** The description needs a `## API changes` section naming `` `@prisma/orm-family-sql/runtime: RuntimeOptions` `` and `` `@prisma/orm-postgres (not exported): PostgresExecutionOptions` `` with a reason each (job 142129613761). The other CI jobs had not run at review time (fork, awaiting approval).
- **F03 (should fix): ADR 210 not updated.** Its "Reuse opt-out" section names only the driver flag. Add an update note at the top of `docs/architecture docs/adrs/ADR 210 - Prepared Statements - Author Surface and Driver SPI.md` describing the runtime `prepare` option.
- **F04 (should fix): agent skill not updated.** `skills/prisma-8/references/runtime.md` around line 324 lists the `postgres()` options; add `prepare: 'client'` for poolers. The PR body says no skill change is needed; the PR template asks for one when a public option is added.
- **F05 (nit): README overstates "once".** `packages/3-targets/postgres/9-facade/README.md:298` says the statement is prepared "once in the database"; it is once per connection (ADR 210, lazy handle allocation).
- **F06 (nit): doc comment style.** `postgres-options.ts:45-48` uses `"database"` while `sql-runtime.ts:158-160` uses `'database'`, and breaks the comment across two lines.
- **F07 (nit): the facade test covers `query` only.** `prepare-option.test.ts` never runs a `PreparedExecution`; the runtime test does. Acceptable.
- **F08 (nit): no runtime check of the value.** A JavaScript caller passing `prepare: 'none'` gets `'database'` silently (`sql-runtime.ts:416`, `:1407`).

## Tests: do they fail without the change?

By reading, yes for the `'client'` cases. Without the runtime change `prepare` is dropped and the handle is always set, so `sends prepared statements without a handle when prepare is client` fails in both `packages/2-sql-family/5-runtime/test/prepare-mode.test.ts` and `packages/3-targets/postgres/9-facade/test/prepare-option.test.ts`. The default and `'database'` cases pass either way; they guard against regressions. The casts `buildAst() as PreparedParamRef` are in tests and match existing tests (`prepared-execute.test.ts:87`). Test names omit "should". The facade test mocks only the driver's `create()`, as SevInf asked.

## SevInf's requested changes (review on 8fd81a1917, CHANGES_REQUESTED)

| Request | Addressed? | Evidence |
| --- | --- | --- |
| The serverless type test only restates the declaration | Yes | `postgres-serverless.types.test-d.ts` is no longer in the diff; `postgres-options.types.test-d.ts` only adds `'prepare'` to the omitted keys. |
| Mock a driver, not low-level `pg`, and check the runtime sends no handle in `'client'` mode | Yes | `prepare-option.test.ts` mocks `@internal/driver-postgres/runtime` `create()` with a recording driver and asserts `hasHandle`; runtime-level test in `prepare-mode.test.ts`. |

SevInf has not re-reviewed; the request for changes still stands on GitHub.

## Deferred (out of scope)

- Whether SQLite and MySQL clients should offer the same option. That is a product choice beyond this issue; it only enters this PR if F01 is fixed by moving `prepare` into `RuntimeExecutionOptions`.

## Acceptance-criteria verification

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1 handle by mode, query and execute, both facades | **PASS** | Runtime test asserts both methods; facade test asserts `query` on both facades. |
| AC2 tests fail without the change | **PASS** | By reading, the client-mode cases fail. |
| AC3 doc comment and README | **PASS** | `postgres-options.ts:45-49`, `README.md:298`. Wording nits F05, F06. |
| AC4 no facade ignores the option | **FAIL** | Supabase, F01. |
| AC5 ADR and skill current | **FAIL** | F03, F04. |
| AC6 CI green | **FAIL** | F02; other jobs not yet run. |

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 3 | AC1, AC2, AC3 |
| FAIL | 3 | AC4, AC5, AC6 |
