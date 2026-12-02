# System-design review: prisma/orm#30957

Range: `origin/main...refs/review/pr-30957` (head d4f0184b8a). Read: repository CLAUDE.md, project intent, vision, steering list, ADR 210, the Postgres driver, the SQL runtime, both Postgres facades, the Supabase facade.

## Problem and whether it is real

Real on `main`. ADR 210 ("Reuse opt-out") names the driver option `preparedStatements: false` as the escape hatch for poolers, and the driver honours it (`packages/3-targets/postgres/3-driver/src/postgres-driver.ts:88-94`, `:213-216`). But `postgres()` creates the driver with only cursor options (`packages/3-targets/postgres/9-facade/src/runtime/postgres.ts:167-169`), so no facade user can reach it. ADR 210 says the lowering reuse is "the universal half of the benefit", so wanting it without server-side preparation is a supported use.

## Shape of the fix

The PR does not pass the driver flag. It adds `prepare?: 'client' | 'database'` to the SQL family's `RuntimeOptions` (`packages/2-sql-family/5-runtime/src/sql-runtime.ts:158-161` on the PR head) and, in `'client'` mode, the runtime builds the request without a handle (`preparedRequest`, `sql-runtime.ts:1406`). The driver already treats "no handle" as "run unnamed" (`postgres-driver.ts:214`, `:226`), so the effect is the same as `preparedStatements: false`.

- The name and values are what the maintainers asked for on #30934 and #30936. The name says where preparation happens, which avoids the contradiction wmadden raised about `preparedStatements: false` beside `db.prepare()`.
- Putting the decision in the runtime is what SevInf asked for ("checked that runtime does not send in prepared statement handle"). It is driver-agnostic and needs no SPI change. It fits ADR 210's note that a driver that ignores the slot gives the same shape as the opt-out.
- Consequence: the runtime that runs the statement decides, not the one that prepared it. The README says so (`README.md:298`). Each facade owns one runtime and one driver, so in practice the setting follows the client.
- Framework domain: not touched. All source changes are in `packages/2-sql-family` and `packages/3-targets/postgres`.
- Vision: an explicit, opt-in escape hatch ("High-level abstractions must have escape hatches"; "explicit and unambiguous"). No steering-list entry covers it.

## Design concerns

1. **The option leaks to `supabase()` without being wired.** `SupabaseOptions` includes `PostgresOptionsBase`, which extends `PostgresExecutionOptions` (`packages/3-extensions/supabase/src/runtime/supabase.ts:179-183`), so `supabase({ prepare: 'client' })` type-checks. Its runtimes are built from `toRuntimeOptions(options)` only (`supabase.ts:422-428`), so the option is silently ignored. Supabase's pooler is the most likely place a user needs this. This is a correctness defect, not just a gap.
2. **The option is wired beside, not through, the existing copy mechanism.** `toRuntimeOptions` (`packages/2-sql-family/5-runtime/src/execution-options.ts:10-26`) uses a mapped type that forces every key of `RuntimeExecutionOptions` to be copied. The PR adds `prepare` to `RuntimeOptions` and to `PostgresExecutionOptions`, then copies it by hand in each Postgres facade (`postgres.ts:176`, `postgres-serverless.ts:226`). That is how concern 1 happened. Moving `prepare` into `RuntimeExecutionOptions` would make every facade that uses `toRuntimeOptions` carry it, including Supabase. It would also expose it on SQLite and MySQL; that is a maintainer choice (database-level prepared statements and poolers exist on MySQL too). If the maintainers want Postgres only, wire Supabase explicitly instead.
3. **ADR 210 now describes only half the mechanism.** Its "Reuse opt-out" section and principle 3 say the driver decides. The facade-reachable opt-out is now a runtime option. The repository's doc-maintenance rule calls for an update note on ADR 210 naming `prepare` and saying the driver flag stays as the driver-level switch.

## Naming

`prepare` on the client options next to the `db.prepare()` method reads as "where `db.prepare()` prepares", which is the intended meaning. Values `'client'` and `'database'` name the place, with no qualifier prefixes. The private field `prepareMode` is fine.

## Test strategy

The property to prove is "no handle reaches the driver in client mode, for both `query` and `execute`, through every client that offers the option". The runtime test proves it for both methods; the facade test proves it for `query` on both Postgres facades. Supabase is not covered.
