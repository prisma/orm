# Slice 5b: the SQL family publishes only the names someone outside it uses

One pull request, the second of four. The framework's pull request (prisma/orm#31361) set the method: the test for a name, how a name stops being published, the census and its table. [5-framework-names.md](5-framework-names.md) holds all of it, including what was decided while building it. This slice applies the same method to `@prisma/orm-family-sql` and does not repeat it. Where the SQL family raises a case that file does not settle, decide it the way that file would and record it below.

## What is different here

- **The prepared-statement seam of `SqlRuntimeBase`.** Slice 1 left the members keyed by `ea_preparedStatementQuery`, `ea_preparedStatementExecute` and `ea_transactionStart`, typed with `Ea_TransactionStartTarget`, while `SqlRuntimeBase` and `ConnectionProvider` are GA. Six protected members the Supabase extension uses are still GA: `acquireRawConnection`, `queryAgainstQueryable`, `executeStatisticsAgainstQueryable`, `runPreparedQueryAgainstQueryable`, `runPreparedExecuteAgainstQueryable` and `planContentHashFor`. Our starting position: the seam exists for one below-GA extension, so it gets the Early Access level by name, as slice 3 did for the rest of it; and `PreparedStatementInternals` is renamed without "internal" if slice 3 has not already done so. Check that against what an outside SQL target needs to subclass `SqlRuntimeBase`: if a member is something any such target must override or call, it stays GA, with the reason recorded.
- **`BuiltinFunctions` and `FunctionsContext`.** The published `Functions` type names them in its signature, so under test 5 they are published again, unless the census shows `Functions` itself goes.
- **The extension guides that import from `@internal/*`.** Published extension guides still tell authors to import from workspace packages, such as the rc.11 to rc.12 step that imports from `@internal/sql-relational-core/ast`. An extension author cannot import those. Each such step names the published path that exports the same declaration, or says what to do without the name, as the framework slice did for names 8.0 no longer publishes. Sweep every guide under `skills/prisma-8/upgrading/extension/upgrades/`, not only the SQL ones, since the cause is the same.
- **`migration-tools/package`** belongs to the toolchain and is decided in the toolchain's slice.

## What the pull request carries

As for the framework: `audit-names/sql-family.md` from the census, overrides in `name-dispositions.mjs`, break records in `api-breaks.json`, a pending upgrade guide for extension authors, `api.txt` regenerated, the plan's status line, and this file's "Decided while building" section.

## Done when

- Every published name of `@prisma/orm-family-sql` passes one of the five tests or carries a level prefix, and the generated table says which, with evidence.
- No extension guide tells an author to import from `@internal/*`.
- The API check passes, with each break recorded.
- CI is green and a drive code review of the final commit is clean.

## Decided while building
