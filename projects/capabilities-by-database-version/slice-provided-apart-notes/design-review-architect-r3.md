# Architect review, round 3: slice-provided-apart.md

Reviewer persona: architect. Read-only review of the revised `projects/capabilities-by-database-version/slice-provided-apart.md`, against round 2 (`design-review-architect-r2.md`). I read the revised design in full. Against the code I rechecked the plane rules and entry planes in `architecture.config.json` and the planes of the PostgreSQL facade's `src/config/**` and `src/contract/**`. I also rechecked where `DatabaseVersion` is exported, PostgreSQL's `server-version.ts`, `define-config.ts` and its `ContractEntry` type, and PostgreSQL's control descriptor in `1-target/src/exports/control.ts`.

## Round 2 findings

| Finding | Status | Where |
| --- | --- | --- |
| A2-01, the shared entry point was in the migration plane | Resolved | Decision 11: `@internal/family-sql/contract-entry-nodes`, in the shared plane, registered in `architecture.config.json`, `package.json` and tsdown; decision 10: `requiredCapabilitiesFix` builds plain strings in `@internal/sql-contract`, so `defineContract` does not load `@internal/ts-render` |
| A2-02, `DatabaseVersion` imported into the shared plane | Resolved | Decision 4: `CapabilitiesByVersion` is keyed `number \| ${number}.${number}` and uses no framework type; decision 7: the comparison's input label is `string` |
| A2-03, literal key types of the exports | Resolved | Decision 4: every table keeps PostgreSQL's record shape, `as const satisfies Record<<Database>Version, …>`, and exports index it (`mysqlCapabilitiesByVersion['8.4']`); a type test per facade; acceptance criterion 5 |
| A2-04, the example in the refusal | Resolved | Decision 10, "This reverses one point of the 2026-11-27 direction", with the reason and the line added to the plan's "Before 8.0" list |
| A2-05, two entry cases | Partly: both are now refused at run time with a stated code, but the type still accepts the first (A3-01) | Decision 9 (types); decision 10, table rows 4 and 5, "all with `CONTRACT.ARGUMENT_INVALID`" |
| A2-06, runtime target descriptors and MongoDB's source | Resolved | Decision 1, paragraph on runtime target descriptors; the MongoDB non-goal |
| A2-07, the floor constants | Resolved | Decision 5, "Constants": `MYSQL_MIN_SERVER_VERSION`, `MARIADB_MIN_SERVER_VERSION`, `SQLITE_MIN_VERSION` |
| A2-08, "(if exported)" | Resolved | Decision 3, last bullet |

Keeping PostgreSQL's record shape for every table is a better answer to A03 than the row list I recommended in round 1. It is one shape for the concept, PostgreSQL's table and its lookups do not change, each export keeps its literal keys by indexing, and the `satisfies Record<<Database>Version, …>` check that ties each supported version to a row is kept for every database. Reading the versions from the keys with the same parser that reads the database's text (decision 4, decision 6) avoids a second representation of a version.

## New findings

### A3-01. The Prisma schema entry's type accepts a `.ts` path

**What is wrong.** Decision 9 types the entry as `{ readonly path: string; readonly requiredCapabilities: RequiredCapabilities }`. Decision 10 refuses `{ path: 'contract.ts', requiredCapabilities: […] }` at run time with PostgreSQL's message, but the type accepts it. PostgreSQL's `PostgresContractEntry<Path>` refuses it in the type too: an entry whose `Path` ends in `.ts` takes `requiredCapabilities?: never`. So a mistake PostgreSQL reports at compile time is only reported at run time on the other three databases, and the entry types of the four facades differ in shape.

**Why it matters.** Small, but the slice's goal is that these databases take the list "in the same places as PostgreSQL's", and decision 9 makes a point of catching mistakes at type-check.

**Fix.** Type the entry as PostgreSQL's is, generic in its path: `{ readonly path: Path } & (Path extends `${string}.ts` ? { readonly requiredCapabilities?: never } : { readonly requiredCapabilities: RequiredCapabilities })`, with the list required where PostgreSQL's is optional. Add the case to acceptance criterion 7's type tests.

### A3-02. The rule for passing a table to the descriptor reads as general, but PostgreSQL's descriptor does not follow it

**What is wrong.** Decision 8, "Tables for tests", says: "A control target descriptor passes its table both to its signing hook and to every runner it creates." MySQL's and SQLite's descriptors become factories that take an optional table (`createMysqlControlTargetDescriptor(table?)`, `createSqliteControlTargetDescriptor(table?)`). PostgreSQL's control descriptor stays a fixed object: its hook calls `postgresDatabaseCapabilitiesNotProvidedByTable` (PostgreSQL's own table) and its runner is created with the default table (`postgres/1-target/src/exports/control.ts` ~74-79 and `createRunner`). Read cold, the sentence says all four do this. A builder could reasonably change PostgreSQL's descriptor too, which would contradict acceptance criterion 11 ("PostgreSQL's table, exports … unchanged").

**Fix.** Scope the sentence to MySQL, MariaDB and SQLite, and add one sentence that PostgreSQL's descriptor is unchanged: its tests pass a table to `createPostgresMigrationRunner` directly, as they do today.

## What is sound in this revision

- One table shape for all four SQL databases, PostgreSQL's, with literal keys kept by indexing and a type test for each export.
- The shared module and the refusals respect the plane rules. The application's import path for `defineContract` stays free of the code renderer.
- The reversal of the 2026-11-27 point is stated with its reason, and PostgreSQL's matching change is put on the 8.0 list, so all four databases end with the same refusal.
- The one framework wording change now says plainly that it changes PostgreSQL's text too, and names the test that asserts it.
- The constants follow the existing names for databases with a server and drop "server" only for SQLite, with the reason given.
- Decision 1 now covers runtime target descriptors and MongoDB's own metas and pack type, so no component type is left with a member that nothing reads.

## Verdict

Satisfied. 2 findings, both small: A3-01 makes one mistake a compile-time error as on PostgreSQL, and A3-02 makes one sentence say what it covers. Neither changes the design's structure or leaves a builder with a choice that matters beyond its own scope, and both can be applied as edits without another review round.
