# Principal engineer review, round 3: slice-provided-apart.md

Reviewed: the revised `projects/capabilities-by-database-version/slice-provided-apart.md`, against the code on `tml-capabilities-provided-apart` at af32d5340a. Read-only; nothing was built or run.

## Round-2 findings

| Finding | Status | Where it is answered |
| --- | --- | --- |
| P2-01 table shape breaks lookups by version and literal types | Resolved | Decision 4. Every table keeps PostgreSQL's record shape, declared `as const satisfies Record<<Database>Version, …>`, and each export indexes the table (`mysql8_4 = mysqlCapabilitiesByVersion['8.4']`). A type test per facade checks the literal keys. PostgreSQL's table, exports and lookups are unchanged. |
| P2-02 `DefinitionAdapter` | Resolved | Decision 1, "`DefinitionAdapter` stays" |
| P2-03 plane of the shared init pieces | Resolved | Decision 11: `@internal/family-sql/contract-entry-nodes`, in the shared plane. Decision 10's `requiredCapabilitiesFix` builds plain strings, so `defineContract` does not load `ts-render`. |
| P2-04 compile-time check through `MysqlClientFactory` | Resolved | Decision 12: `MysqlClientFactory` gains the stack type parameters, and the runtime descriptors are exported with literal `capabilities` |
| P2-05 PostgreSQL wording change | Resolved | Decision 7, last paragraph |
| P2-06 tables for tests | Resolved | Decision 8, "Tables for tests": SQLite's factory is exported, and a descriptor passes its table to its hook and to every runner it creates |
| P2-07 refusals for `.ts` entries and `.mts`/`.cts`/`.tsx` strings | Resolved at run time; the type still allows one of them (P3-02) | Decision 9, last sentence; decision 10, table row 4 |
| P2-08 small gaps | Resolved | Decision 3 drops "(if exported)"; decision 11 registers each new export; decision 15 adds the step for component authors. The MySQL runtime adapter's `descriptorMeta.capabilities ?? []` (`runtime-adapter.ts:69`) keeps working once the shared meta drops the member, so no change is needed there. |
| P2-09 callers of the helpers | Resolved | Decision 14, "Test helpers take the list explicitly" |

## New claims checked against the code

- **Decision 4, the record type.** `Readonly<Record<number | `${number}.${number}`, DatabaseCapabilities>>` accepts every table:
  - PostgreSQL's existing `{ 15: …, 16: …, 17: …, 18: … } as const satisfies Record<PostgresVersion, …>` (`postgres/1-target/src/core/server-version.ts`) is assignable to it.
  - `'8.4'`, `'10.11'` and `'3.38'` match `` `${number}.${number}` ``.

  JavaScript returns every key as a string, so parsing each key and ordering by the parsed version is needed. The design says to do that. A key that is a whole number becomes a numeric label, so PostgreSQL's `firstVersion: 16` and `oldestSupported: 15` stay numbers, as `postgres/1-target/test/database-capabilities-not-provided.test.ts:46, 98` assert. `CapabilitiesByVersion` is not in any public API report, so moving it breaks nothing outside the repository.
- **Decision 7, PostgreSQL's conversion.** `{ version: [major, minor] }` compared part by part, with a missing part counting as 0, gives the same row as today's `rowVersionOf` (`postgres/1-target/src/core/database-capabilities-not-provided.ts:31-39`), which compares majors only. For example, `15.4` reads with row `15`, and `14.10` is older than `15`.
- **Decision 6, the parser.** The widened regular expression reads a key that is a whole major (`15`). For a database's text it only accepts more inputs (a bare major), and no text that was readable before is read differently.
- **Decision 8, SQLite's factory.** Correct. `sqlite/1-target/src/exports/control.ts` re-exports the default from `core/migrations/control-target.ts`, where `createSqliteControlTargetDescriptor` is module-private (line 50). Exporting it from that entry and making the default its result is a contained change.
- **Decision 11, the plane.** Correct. `packages/2-sql-family/9-family/src/core/**` is shared plane in `architecture.config.json`, and shared code may import only shared code. The MySQL, MariaDB and SQLite facades already depend on `@internal/family-sql`. They do not depend on `@internal/ts-render`, and do not need to, because they import the classes, not `TsExpression`.
- **Decision 12.** The design states the annotations correctly: `mysql` (`mysql/1-mysql/9-facade/src/runtime/mysql.ts:525`) and `mariadb` (`2-mariadb/9-facade/src/runtime/mariadb.ts:68`). PostgreSQL's literal-typed runtime descriptors are at `2-adapter/src/exports/runtime.ts:50` and `3-driver/src/exports/runtime.ts:180`.
- **Decision 1, runtime target descriptors.** No code reads a target descriptor's `capabilities` at run time. The only readers of `capabilities` are `stack-capabilities.ts` (adapter and driver), `contract-enrichment.ts`, `control-stack.ts` and `build-contract.ts`, and decision 1 removes the last three. One type, though, requires the member; see P3-01.

## Findings

### P3-01. MongoDB's public pack type requires `capabilities`, and two API reports are missing from the list

**What is wrong.** `MongoTargetPack` (`packages/3-targets/mongo/1-target/src/exports/pack.ts:14`) declares `readonly capabilities: readonly []`. It is public: `@prisma/orm-target-mongo/api.txt:384-386`. Decision 1 removes `capabilities` from MongoDB's `descriptor-meta-runtime.ts`, so `const mongoTargetPack: MongoTargetPack = mongoTargetDescriptorMeta` (line 27) stops compiling. Separately, decision 15's list of API reports omits two packages whose reports mention `capabilities` today:

- `@prisma/orm-target-mongo` (3 mentions);
- `@prisma/orm-target-postgres` (5 mentions; its descriptors' inferred types carry `capabilities: readonly []`).

**Failure.** The build breaks in the MongoDB target, which the non-goals say does not change, and two API-report checks fail in CI with breaks that have no recorded reason.

**Fix.** Decision 1 names `MongoTargetPack`'s `capabilities` member as removed. Decision 15 adds `@prisma/orm-target-mongo` and `@prisma/orm-target-postgres` to the API reports, each break with its reason.

### P3-02. The entry type still accepts a `.ts` path with a list

**What is wrong.** Decision 9 types the entry as `{ readonly path: string; readonly requiredCapabilities: RequiredCapabilities }`. So `{ path: './contract.ts', requiredCapabilities: [...] }` type-checks and is refused only at run time (decision 10, row 4). PostgreSQL rejects it at the type level with a conditional type (`PostgresContractEntry<Path>`, `postgres/9-facade/src/config/define-config.ts:39-44`).

**Failure.** No wrong behaviour reaches the database. The author learns about the mistake when the CLI loads the config, not in the editor, and acceptance criterion 7's type tests do not cover the case.

**Fix.** Type the entry as PostgreSQL's is: `Path extends `${string}.ts` ? { requiredCapabilities?: never } : { requiredCapabilities: RequiredCapabilities }`, with the list required. Add the case to acceptance criterion 7's type tests.

## Verdict

Satisfied, on the condition that the two small fixes above are applied. Every round-2 finding is resolved; P2-07 is resolved at run time, and its type-level half is now P3-02. P3-01 is a compile error and two missing API reports, each with a one-line fix. P3-02 moves a run-time refusal to the type level. Neither changes a decision. The decisions are now specific enough to build without guessing, and their factual claims match the code.
