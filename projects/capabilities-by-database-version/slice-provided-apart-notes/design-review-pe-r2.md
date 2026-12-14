# Principal engineer review, round 2: slice-provided-apart.md

Reviewed: the rewritten `projects/capabilities-by-database-version/slice-provided-apart.md` (274 lines), against the code on `tml-capabilities-provided-apart` at af32d5340a. Read-only; nothing was built or run.

## Round-1 findings

| Finding | Status | Where it is answered |
| --- | --- | --- |
| P01 type-level addition | Resolved, with one wrong removal (P2-02) | Why item 5; decision 1, "Removed from the SQL family"; acceptance criterion 2 |
| P02 lockout of MySQL 8.0 and others | Resolved | Decision 15, "The support floor becomes enforced" |
| P03 PostgreSQL finding data | Resolved for the data; the table shape opens a new break (P2-01) | Decision 4 (numeric labels), decision 7 (wrappers keep their signatures) |
| P04 rebuild order and global key | Resolved | Decision 2 (new symbol key; rebuild, then `refuseOtherTargetOnLoad`, then the warning; a test) |
| P05 test helpers | Resolved; one gap in its wording (P2-09) | Decision 14, "Test helpers take the list explicitly" |
| P06 ready `ContractConfig` | Resolved | Non-goals, second bullet |
| P07 refusal without the line | Resolved; two cases missing (P2-07) | Decisions 9 and 10 |
| P08 SQLite signing wiring and check position | Resolved | Decision 8, "Signing", "SQLite's check after applying", "The runners' check before applying" |
| P09 Prisma's own tables | Resolved | Decision 13 |
| P10 adapter lists | Resolved, by removing them | Decision 3, last bullet. Removal is a sound choice: a spread of a removed list fails to compile, which is better than silently getting nothing. One hedge remains (P2-08). |
| P11 acceptance criteria | Partly resolved | Acceptance criteria 2, 10, 13 and 14. A real-database test still cannot inject a table on SQLite (P2-06), and the compile-time check does not reach `mysql()` or `mariadb()` (P2-04). |
| P12 SQLite library version | Resolved | Decision 6, "SQLite's version is the library's" |
| P13 points left to guess | Resolved | Decision 4 (shape), decision 5 (constants), decision 6 (reader and parser), decisions 1 and 3 (driver meta, MariaDB's driver) |
| P14 blast radius | Resolved | Decisions 14, 15 and 16 |

## New claims checked against the code

- **Decision 1, framework removals.** These are where the design says:
  - `ComponentMetadata.capabilities` (`framework-components.ts:21`) and its doc comment at line 19.
  - The `capabilities?: never` on `ExtensionPackRef` (line 271) and on `ExtensionDescriptor` (line 386).
  - `unionCapabilityKeys` and its export (`exports/components.ts:26`).
  - The runtime descriptor types (`execution/execution-descriptors.ts`).

  The only users of `unionCapabilityKeys` are the five additions and PostgreSQL's stopgap, all of which go. `capabilityKeysDeclaredBy` stays, read only by `stack-capabilities.ts`.
- **Decision 1, `DefinitionAdapter`.** The claim is wrong; see P2-02.
- **Decision 3, MariaDB's driver.** Correct. `2-mariadb/3-driver/src/core/runtime/runtime-driver.ts` wraps `createMysqlRuntimeDriverDescriptor`. MariaDB's introspection is MySQL's (`2-mariadb/2-adapter` has only `catalog.ts`).
- **Decision 3, "`mysqlAdapterCapabilities` (if exported)".** It is exported: `@prisma/orm-target-mysql/api.txt:948, 1009`.
- **Decision 4, the table shape.** The shared row type and `DatabaseVersion` are reachable: `@internal/sql-contract` already imports `@internal/framework-components/control`. Converting PostgreSQL's table breaks the code that indexes it by version number; see P2-01.
- **Decision 7, wrappers.** The wrappers' signatures are kept as stated. The wording change breaks a PostgreSQL message test; see P2-05.
- **Decision 8, runner positions.** Correct. SQLite's `ensureNoSpaceDeclaresReservedTable` is at line 235 and the pragma at 240. MySQL's policy check is at lines 102-123. PostgreSQL checks before its policy check (lines 371-377). Of the factories, `createMysqlControlTargetDescriptor` and `createMysqlMigrationRunner` are exported. SQLite's `createSqliteControlTargetDescriptor` (`control-target.ts:50`) is module-private; see P2-06.
- **Decision 10.** Correct. `contractError` in `sql-contract/src/contract-errors.ts` allows `CONTRACT.ARGUMENT_INVALID`. The language server publishes a thrown config failure as a document diagnostic (`config-resolution.ts:44-50`).
- **Decision 11, plane.** The chosen plane breaks the layering rules; see P2-03.
- **Decision 12, `createMysqlClient`.** The type annotations on `mysql` and `mariadb` erase the new type parameters; see P2-04.
- **Decision 13.** Correct. SQLite writes its signatures with the builder that uses no contract (`control-adapter.ts:448-466`, `contract: undefined`), so an empty list for the space of Prisma's own tables gates nothing.
- **Decision 14.** The helpers are where the design says. The callers include MySQL's facade tests too; see P2-09.

## Findings

### P2-01. The new table shape breaks every lookup by version number, and can widen PostgreSQL's literal types

**What is wrong.** Today `postgresCapabilitiesByVersion` is a record keyed by major version. The facade reads it as `postgresCapabilitiesByVersion[15]` … `[18]` (`9-facade/src/contract/contract-capabilities.ts:8-14`). At least six PostgreSQL test files index it the same way, such as `[18]`, `[17]` and `[16].filter(…)`:

- `contract-capabilities-are-the-list.test.ts`
- `config/required-capabilities.test.ts`
- `config/prisma7-schema-required-capabilities.test.ts`
- `config/capabilities-routes.test.ts`
- `contract-builder/contract-capabilities.test.ts`, which asserts `toBe(postgresCapabilitiesByVersion[version])`

Decision 4 turns the table into an array of four rows. Index 18 of a four-row array is a type error on a tuple, and `undefined` at run time. Decision 4 also says the exports are "looked up by label". A lookup with `.find` returns the row type, whose `capabilities` is `DatabaseCapabilities` (`` readonly `db.${string}`[] ``). That loses the literal keys.

**Failure.**
- `postgres17` and its siblings would no longer carry literal keys. Every contract type that spreads them would then require `` `db.${string}` ``. `HasCapabilities<…, 'db.returning'>` becomes true for any `db.` key, so a type-level gate stops gating: a method stays available after the author filtered its key out of the list.
- `DefaultRequiredCapabilities` and PostgreSQL's API report change as well.
- Acceptance criterion 11, "its tests change only where they build a table", is false: they change wherever they read the table too.

**Fix.**
- Declare each table `as const satisfies CapabilitiesByVersion`.
- Export each row's list by tuple position, with its literal type. For example, `postgres15 = postgresCapabilitiesByVersion[0].capabilities`. Alternatively, keep a named literal constant per row and build the table from those constants. Never use a lookup by label.
- Add a type test that `postgres17`'s element type is the union of its literal keys.
- Amend acceptance criterion 11 to include the tests that read the table by version.

### P2-02. `DefinitionAdapter` also feeds the adapter's aggregate types, so it cannot be removed

**What is wrong.** Decision 1 removes `DefinitionAdapter`. It is also used at `contract-types.ts:167`, `PackAggregateDescriptors<DefinitionAdapter<Definition>>`. That is how the adapter's aggregate overloads reach the contract type, for example MySQL's `count` output codec.

**Failure.** Removing it either fails to compile, or, if the builder drops line 167 to make it compile, loses the result types of the adapter's aggregates on every SQL database. Neither failure is about capabilities.

**Fix.** Remove only `ExtractPackCapabilities` and its two uses in `DerivedCapabilities`. Keep `DefinitionAdapter`.

### P2-03. The shared init pieces are put in the migration plane but used from the shared plane

**What is wrong.** Decision 11 puts `@internal/family-sql/init` in the migration plane. Its classes are used from modules in the shared plane:

- the facades' `config/**` and `contract/**` (`architecture.config.json`), whose refusals in decision 10 render with `RequiredCapabilitiesList`;
- PostgreSQL's `config/required-capabilities-not-listed.ts`, `config/define-config.ts` and `config/contract-entry-nodes.ts`, which use the entry classes and the list.

`planeRules.shared.forbid` includes `migration`.

**Failure.** `pnpm lint:deps` fails. The builder then has to choose between moving the plane and keeping the pieces in each facade.

**Fix.** Register the new entry in the shared plane. The `init` contributions in the migration plane may import shared modules, so they are unaffected. A name that says what it holds, such as `@internal/family-sql/required-capabilities-list`, fits better than `/init`.

### P2-04. The compile-time check does not reach `mysql()` or `mariadb()`

**What is wrong.** Decision 12 adds adapter and driver type parameters to `createMysqlClient`. But `mysql` and `mariadb` are both annotated with the public type `MysqlClientFactory<TargetId>` (`runtime/mysql.ts:525`, `2-mariadb/9-facade/src/runtime/mariadb.ts:68`). That type's call signature takes `MysqlOptions<…>` and carries no stack types. In addition, the `driver` component is typed `RuntimeDriverDescriptor<…>`, whose `capabilities` is `readonly string[]` after decision 1, which has no literal keys.

**Failure.** Acceptance criterion 13 fails without any error being reported. A contract requiring `conn.notProvided` compiles with `mysql({ contract, url })`.

**Fix.**
- `MysqlClientFactory` takes the stack's adapter and driver types, and its signature intersects the options with `StackProvides<TContract, Stack>`.
- The runtime adapter and driver descriptors that `mysql()`, `mariadb()` and `sqlite()` use are exported with literal `capabilities` types, as PostgreSQL's `3-driver/src/exports/runtime.ts:179-180` is.
- `MysqlClientFactory`'s change goes in the API report.

### P2-05. The wording change alters a PostgreSQL message the design says stays the same

**What is wrong.** Decision 7 changes the `version-not-read` text from "a {database} server" to "a {database} database". Acceptance criterion 11 says PostgreSQL's messages do not change, but `postgres/1-target/test/migrations/verdict-database-capabilities.test.ts:106` asserts the old text.

**Fix.** Say that this one PostgreSQL message changes and its test with it, and amend acceptance criterion 11.

### P2-06. Tables for real-database tests cannot reach SQLite, or the runner a descriptor creates

**What is wrong.**
- `createSqliteControlTargetDescriptor` (`sqlite/1-target/src/core/migrations/control-target.ts:50`) is not exported. A test for acceptance criterion 10 that runs `db sign` through a config cannot build a SQLite target with another table.
- Each descriptor creates its runner in two places (`migrations.createRunner` and `createRunner`; MySQL `control-target.ts:69-93`, SQLite `:72, :101`). The design does not say that a descriptor given a table hands it to its runner.
- The design also does not say that SQLite's check after applying, which decision 8 adds, uses that table.

**Failure.** A test that injects a table into the descriptor gets a runner, and a check after applying, that read the default table. Then `db migrate` does not refuse, and acceptance criterion 10 fails or is tested only partly.

**Fix.** Export SQLite's factory from its target's control entry. Say that each descriptor passes its table to every runner it creates and to SQLite's check after applying.

### P2-07. Two `contract` cases have no refusal

**What is wrong.**
- The new type `{ readonly path: string; readonly requiredCapabilities: … }` accepts `{ path: './contract.ts', requiredCapabilities }`. PostgreSQL refuses that with its own message (`postgres/9-facade/src/config/define-config.ts:83-90`); decision 10's table has no row for it.
- Today MySQL refuses `.mts`, `.cts` and `.tsx` paths with `typescriptContractNotTs` (`define-config.ts:93-95`). Under decision 10 those strings would get "A Prisma schema lists the capabilities it requires…", which is the wrong advice.

**Fix.** Add both rows to decision 10: the `.ts` entry with a list gets PostgreSQL's message, and `.mts`, `.cts` and `.tsx` keep `typescriptContractNotTs`, checked before the Prisma schema refusal. Type the entry's `path` as PostgreSQL's `PostgresContractEntry` does, so a `.ts` path cannot carry a list.

### P2-08. Small gaps for the builder

- **Decision 3.** Drop "(if exported)": `mysqlAdapterCapabilities` is public. Say whether `createMysqlRuntimeAdapter`'s `capabilities` option (`mysql-adapter.ts:33`) is removed, now that both MySQL and MariaDB pass `[]`.
- **New exports need registration.** Each new export (`./server-version`, `./server-version-range`, the version reader, and the driver's `./capabilities`) needs a `package.json` exports entry, a tsdown entry and an `architecture.config.json` plane entry, as PostgreSQL's have (`architecture.config.json:562, 568, 754`). Their public `src-gen` files are then regenerated.
- **Upgrade instructions.** For authors of components, they should also say to remove `capabilities` from control descriptors, pack refs and target descriptors. An object literal that keeps it becomes an excess-property error.

### P2-09. The helper rule does not name every caller

**What is wrong.** Decision 14 names SQLite's and PostgreSQL's callers of `sqlContextInput`. Its other callers include MySQL's facade tests (three files) and `test/integration` (eight files). The rule "the keys it received before from the stack" is also not quite right, because those keys included the four keys decision 5 removes.

**Fix.** Say that each caller passes its target's row and driver lists (PostgreSQL `[]`), which are the keys it received before minus `db.limit`, `db.orderBy`, `db.foreignKeys` and `db.enums`.

## Verdict

Not satisfied. Every round-1 finding is answered, P11 only partly. P2-01 to P2-04 are concrete breaks in the rewrite:

- P2-01: lookups by version number fail, and PostgreSQL's literal types are at risk.
- P2-02: removing `DefinitionAdapter` breaks the adapter's aggregate types.
- P2-03: the shared init pieces violate the layering rules.
- P2-04: the compile-time check never fires on MySQL or MariaDB.

P2-05 to P2-09 are small and each has a stated fix. None changes the design's direction.
