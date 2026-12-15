# Principal engineer review, round 1: slice-provided-apart.md

Reviewed: `projects/capabilities-by-database-version/slice-provided-apart.md` (uncommitted, on branch `tml-capabilities-provided-apart` at af32d5340a), against ADR 335, `wip/mozart/pg-reference.md`, the three maps, and the code each decision touches. Read-only; nothing was built or run.

## What is sound

- **The four additions exist as described.** `control-stack.ts:775`, `load-contract-source.ts:338`, `language-server/src/config-resolution.ts:129`, `psl-parser/src/bind-psl-schema.ts:28`, `build-contract.ts:539-544`, `contract-lowering.ts:1427-1433` and the readers in `contract-psl/src/provider.ts:116-119` and `contract-prisma7/src/provider.ts:190-193` are all where the design says. Removing them, rather than relying on components declaring nothing, is the right call.
- **Keeping `ComponentMetadata.capabilities`.** The runtime check reads `adapter.profile` and the driver instance (`sql-runtime.ts:394`), so moving `conn.interactiveTransactions` from the adapter's profile to the driver instance keeps the run-time warning silent.
- **The removed keys have no readers.** `db.limit`, `db.orderBy` and `db.foreignKeys` have none; every `db.enums` hit is the client's `db.enums` accessor or a comment, not a capability check. Every kept key has a reader in `sql-orm-client`.
- **Signing gets the raw introspected tree.** `db-sign.ts:231-249` and `db-verify.ts:290` pass `schemaIntrospection` straight to `verifySchema`, so the hook sees whatever introspection fills. Carrying the field through rebuilds is harmless.
- **The version texts and statements in decision 6** match what MySQL, MariaDB and SQLite return. `@internal/family-sql` already depends on `@internal/ts-render`, and `DatabaseVersion` is already `string | number`.
- **No stopgap for Early Access packages** is a sound cost decision.

## Findings

### P01. A fifth addition, at the type level, is not removed

**What is wrong.** `contract-ts/src/contract-types.ts:99-120` (`ExtractPackCapabilities`, `DefinitionAdapter`, `DerivedCapabilities`) adds the target pack's and the adapter's `capabilities` to the contract's `requiredCapabilities` type. Decision 1 names only the four run-time additions. The design also removes `capabilities` from `*AdapterContractContributions` without saying what happens to the types that require it: `CapabilityContributor` (`contract-definition.ts:330`, public in `@prisma/orm-family-sql`), `ContractInput.adapter?: Partial<CapabilityContributor>` (`contract-dsl.ts:2222`), and `MysqlDefineContract<Pack, Adapter extends CapabilityContributor>` and `MysqlDefineContractOptions` (public in `@prisma/orm-mysql`).

**Failure.** Goal 1 holds at run time but not in the types. A pack or adapter type that declares a list still widens the contract type, so `transaction()` type-checks and then throws `ORM.CAPABILITY_MISSING`, the opposite of ADR 335's promise that the type and the stored list are the same. Separately, removing the member breaks the `Adapter extends CapabilityContributor` constraint, and the builder has to invent its replacement.

**Fix.** Add a fifth item to decision 1: `DerivedCapabilities` becomes the definition's `requiredCapabilities` alone. `CapabilityContributor` is removed (or reduced to the `types` member, under a name the builder is given). The `Adapter` parameter of `MysqlDefineContract` is constrained by the contributions' shape without `capabilities`. The doc comments at `contract-dsl.ts:2221-2223` and `contract-definition.ts:338` are rewritten. Add to acceptance criterion 1 a type test showing that a definition whose `target` and `adapter` types declare keys has a contract type listing only the author's keys.

### P02. MySQL 8.0, MariaDB 10.6 and MySQL-compatible services start being refused, and the design does not say so

**What is wrong.** After this slice, `older-than-supported` refuses `db sign`, `db verify`, `db migrate`, `db update` and `db init` on any server whose `VERSION()` parses below the first row. No control policy or strict setting can turn that into a warning (ADR 335). Today nothing checks, so these setups work: MySQL 8.0, still very widely deployed; MariaDB 10.6 LTS; Aurora MySQL 3 (`8.0.mysql_aurora.3.x` parses to `[8, 0]`); TiDB (`8.0.11-TiDB-…`); Vitess and PlanetScale (`8.0.x-Vitess`); and anything behind ProxySQL, which by default answers `SELECT VERSION()` itself with its configured `mysql-server_version` unless `mysql-select_version_forwarding` is on. A MySQL 8.4 server behind such a proxy is refused although it qualifies.

**Failure.** After upgrading, an Early Access user on one of these setups cannot migrate or sign. The message tells them to upgrade the database, which for a proxy or a managed service is wrong or impossible. The design lists no consequence, upgrade note or docs change for it.

**Fix.** Record this as a decision with its reason: the README's support floor becomes enforced, which is what PostgreSQL does. Name the affected setups in the upgrade instructions and in the error reference for `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED`, including the ProxySQL setting. If the floor is not meant to lock out MySQL 8.0, the first row must be 8.0, backed by evidence that the kept keys hold there. Either way, decide it in the design.

### P03. The shared function changes PostgreSQL's finding data, which contradicts "PostgreSQL's tests pass unchanged"

**What is wrong.** Decision 7 types each row's label as `label: string` and has PostgreSQL pass labels `'15'`…`'18'`. Today PostgreSQL's findings carry numbers: `firstVersion: 16` and `oldestSupported: 15` (`postgres/1-target/test/database-capabilities-not-provided.test.ts:46, 98`). Those tests compare with `toEqual`, so `'16'` fails. The data also reaches users as `meta.databaseCapabilitiesNotProvided` in the runner's failure and in JSON output. In addition, the existing sort is numeric (`a.firstVersion - b.firstVersion`), which does not work on labels such as `'8.4'`.

**Failure.** Acceptance criteria 10 and 7 cannot both hold. The builder either edits PostgreSQL's tests, against the design's text, or invents a typing.

**Fix.** Type the row's label as `DatabaseVersion`. PostgreSQL passes numbers (`15`) and the other databases pass strings (`'8.4'`). Sort `missing-capabilities` by row position, not by label. Say that `postgresDatabaseCapabilitiesNotProvided({ capabilities, table, serverVersionNumber })` keeps its signature as a thin wrapper, because the existing tests call it.

### P04. The release-candidate rebuild can drop PostgreSQL's wrong-target check, and the shared record breaks across package copies

**What is wrong, part 1.** In `postgres/9-facade/src/config/define-config.ts:136-143`, `defaultRequiredCapabilitiesOfReadySource` receives a config already wrapped by `refuseOtherTargetOnLoad`. Decision 2 says it "replaces such a source by `rebuild(defaultRequiredCapabilities)`". Replacing the wrapped source discards the wrapper. The rebuild closure also replays the caller's original options, including `target`.

**Failure.** `defineConfig({ contract: prismaContract('./x.prisma', { target: mysqlPackRef, … }) })` given to PostgreSQL with no list would emit a MySQL contract with no `CONTRACT.TARGET_MISMATCH`.

**Fix.** Say the order: rebuild first, then apply `refuseOtherTargetOnLoad`, then the warning wrapper. Add a test: a ready source built for another target with no list is still refused.

**What is wrong, part 2.** The record lives on `globalThis` under `Symbol.for('prisma.orm.sql.contractSourcesGivenNoCapabilities')`, so that two copies of the package share it (`sources-given-no-capabilities.ts`). Decision 2 turns the `WeakSet` into a `WeakMap` under the same key. A copy still expecting a `WeakSet` fails `instanceof WeakSet`, and its `Object.defineProperty` on the existing non-configurable property throws `TypeError: Cannot redefine property`.

**Fix.** Use a new symbol key for the map.

### P05. Test helpers stop passing a list, and SQLite tests silently change what they cover

**What is wrong.** Decision 1 says `sqlContextInput` "stops reading `context.capabilities`" but not what it passes instead. About 48 test files use it, and about 28 use `contractSourceContextFromControlStack`. For SQLite, `stack.capabilities` is today the adapter's full list. If the helper passes `[]`, interpretation and the ORM take other paths: include strategy without `db.jsonAgg`, writes without `db.returning`, `upsert` without conflict targets.

**Failure.** Many tests will keep passing while covering a different path. For example, includes fall back from `JSON_ARRAYAGG` to the multi-query strategy. Nothing fails, so nobody notices the coverage loss.

**Fix.** Make the list an explicit, required argument: `sqlContextInput(context, requiredCapabilities)`. SQLite tests pass `[...sqlite3_38, ...sqliteDriver]`, and PostgreSQL tests pass what they pass today (`[]`). Also name the MongoDB tests that construct the context with `capabilities` (`contract-prisma6/test/support.ts:34` uses `mongoStack.capabilities`, and about 10 sites pass `capabilities: []`). "MongoDB gets no change" is true of the product, not of its tests.

### P06. Accepting a ready `ContractConfig` on MySQL, MariaDB and SQLite is new surface with no producer

**What is wrong.** Decision 9 has these facades' `defineConfig` accept a ready `ContractConfig`. Today `contract` is typed `string` (`mysql/1-mysql/9-facade/src/config/define-config.ts:24`), and three type tests pin that on purpose (`define-config.ready-config.types.test-d.ts` in the MySQL, MariaDB and SQLite facades: "takes only a contract path: if it is to take a ready contract config, pass that config through refuseOtherTargetOnLoad first"). These facades export no `prisma7Schema` (a non-goal). The only producers are the family's `prismaContract` and `prisma7Contract`, which need a binding and options a facade user does not have. The design names neither the type tests nor the `refuseOtherTargetOnLoad` wrapper they require.

**Failure.** The slice adds a public input, a refusal path (acceptance criterion 6, "a ready `prismaContract(...)` built with no list") and tests for a form no MySQL, MariaDB or SQLite user writes. If the wrapper is left out, wrong-target contracts are accepted.

**Fix (cheaper).** Accept `string | { path, requiredCapabilities }` only, and drop the ready-config item from acceptance criterion 6. `rebuildOfSourceGivenNoCapabilities` is then used by PostgreSQL alone. If the ready form is kept, give the reason, apply `refuseOtherTargetOnLoad`, and list the three type tests that change.

### P07. The refusal every upgraded project hits does not say what to write

**What is wrong.** Every existing MySQL, MariaDB and SQLite config has `contract: './prisma/contract.prisma'` or a `defineContract` with no list. After upgrading, config load throws on every CLI command and in the editor, with PostgreSQL's message: "State the capabilities your contract requires in requiredCapabilities beside the contract path '…' in the config. The list is missing." PostgreSQL's warning prints the exact line and import (`requiredCapabilitiesNotListed`), but its refusal does not, and the design reuses the refusal.

**Failure.** A user who has not read the upgrade instructions gets a blocked project and no line to paste. The pieces to print it already exist (`RequiredCapabilitiesList.renderTypeScript()` and `importRequirements()`).

**Fix.** For a missing list on these databases, the refusal includes the line and the import for that database and place, built from the moved `RequiredCapabilitiesList`. Two smaller points to settle in the same place:
- Write "any contract string that is not a `.ts` path (a `.prisma` file, a folder or a glob)" instead of "a bare `.prisma` path".
- Say that `requiredCapabilities` is a required property in the types of `defineContract` and of the config entry, unlike PostgreSQL's optional one. About 59 files build MySQL, MariaDB or SQLite contracts, and typecheck should find them, not run-time failures.

### P08. Decision 8 misstates how SQLite signing is wired, and leaves the runner's check position open

**What is wrong.** `db verify` and `db sign` reach the hook through the family's `verifySchema` (`family-sql/src/core/control-instance.ts:617-621, 965-973`), which reads it from the target descriptor. `verifySqliteDatabaseSchema` in `diff-database-schema.ts:60-71` is used only by SQLite's runner after it applies the app space (`runner.ts:181`). So adding the hook to the descriptor is what makes signing work. Changing `diff-database-schema.ts` only changes the runner's post-apply check. PostgreSQL's and MySQL's runners call `family.verifySchema` there instead.

In SQLite's runner, the gap between `ensureNoSpaceDeclaresReservedTable` (line 235) and the transaction includes `PRAGMA foreign_keys = OFF` (line 240). "Before the transaction opens" allows a check after the pragma, which then needs its own restore on the refusal path.

**Fix.** Correct the sentence. Choose one way: SQLite's runner calls `this.family.verifySchema`, as the others do, or it passes the hook. Place the version check directly after line 235, before `readForeignKeysEnabled`. For MySQL, say that the capability check runs before the policy check, as PostgreSQL's does (`postgres runner.ts:371-377`).

### P09. Decision 12 describes Prisma's own tables on MySQL and MariaDB, which have none, and conflicts with decision 13 on snapshots

**What is wrong.** Only SQLite and PostgreSQL have a contract space for Prisma's own tables (`sqlite/2-adapter/prisma-tables.config.ts`, `postgres/2-adapter/prisma-tables.config.ts`). MySQL and MariaDB have no `prisma-tables.config.ts` and no `contract.json` in their targets. Decision 12 says the space's snapshot is re-emitted. Decision 13 says snapshots of earlier migrations keep their lists. SQLite's space ships the snapshot of `20261201T1200_create_prisma_tables`, which holds the old list, and #31316 rewrote that snapshot for PostgreSQL and SQLite.

**Fix.** Decision 12 applies to SQLite only. Its config, which uses the framework's `defineConfig` and not the facade's, lists exactly the keys its tables need, written out even if empty. Its snapshot `9f8c1b9e…/contract.json` and `contract.d.ts` are rewritten to the new list, as #31316 did. Decision 13's "history" rule covers users' and examples' migration snapshots only.

### P10. The adapter lists are "declared `[]`" in decision 3 and "removed" in decision 13

**What is wrong.** `mariadbAdapterCapabilities` and `sqliteAdapterCapabilities` are public (`@prisma/orm-target-mariadb` and `@prisma/orm-target-sqlite` api reports). Decision 3 keeps them as empty lists. Decision 13 tells users to replace imports of "the removed adapter lists".

**Failure.** If they are kept and emptied, an extension or application that spreads `...sqliteAdapterCapabilities` compiles and silently loses every key. `upsert` and `returning` are then refused at run time, and includes change strategy with no error.

**Fix.** Pick one. My recommendation is to keep them as `[]`, as `postgresAdapterCapabilities` is, for parity. Decision 13 then says "now empty", and the upgrade instructions tell users to replace any spread of them with the target and driver lists.

### P11. Several acceptance criteria cannot be verified as written

- **Acceptance criteria 7 and 8** require refusals "against a real database … in CI, for MySQL and MariaDB". CI runs only `mysql:8.4` and `mariadb:10.11` (`.github/workflows/ci.yml:247-260`), which are the first rows, so `older-than-supported` and `missing-capabilities` cannot occur against them. Decision 8 makes only the runner factory accept a table. **Fix:** `createMysqlControlTargetDescriptor` (`control-target.ts:51`) and SQLite's descriptor also take the table. The real-database tests use a table whose first row is newer than the CI server, and assert the refusal from `db sign` and `db migrate`.
- **Acceptance criterion 12** asks for "a driver type that lacks it". Every facade's client is built with its own fixed driver (`createMysqlClient` takes `components.driver`), so a user cannot supply such a driver. **Fix:** test a contract type that requires a `conn.` key the facade's driver does not provide, such as `conn.notProvided`, plus a `StackProvides` type test with a stub driver type. Also say how the shared `createMysqlClient` carries MariaDB's concrete driver type, since `StackProvides` needs it.
- **Missing criteria:** the type-level check from P01, and the editor. A MySQL project whose config lists the capabilities is interpreted with that list (`interpret` through the language server). One whose config lacks the list reports the refusal, not a crash.

### P12. On SQLite the "database version" is the library of whichever process runs the command

**What is wrong.** `SELECT sqlite_version()` reports the SQLite library linked into the process, which for signing is the CLI's `node:sqlite`, not anything stored in the database file. The application may run on another Node with another library. With Node 24 as the minimum, which bundles a SQLite newer than 3.38, the check cannot fail in real use (the design already stubs it for QA).

**Fix.** State this in decision 6 and in the ADR's version-reading rule: on SQLite the `db.` facts are facts of the library that opens the file, and signing checks the library of the process that signs. This is a constraint to write down, not a reason to change the design.

### P13. Points a builder would have to guess

- **Table shape and constants.** PostgreSQL's table is `Record<number, list>` keyed by a single number. The design does not give the type of `mysqlCapabilitiesByVersion`, `mariadbCapabilitiesByVersion` or `sqliteCapabilitiesByVersion` (an array of `{ version, label, capabilities }` rows? a record keyed by `'8.4'`?). It also omits the names of the range constants in `server-version-range.ts`, and what `mysql8_4` indexes. State each exactly.
- **Where the reader and parser live.** PostgreSQL's reader is in the target (`postgres/1-target/src/core/server-version-number.ts`), and the adapter's introspection and the runner both import it. Say the same for each new target: a `read<Db>ServerVersion(driver)` and the parser in `1-target/src/core/`, exported for the adapter. MariaDB reuses MySQL's with its own name.
- **Driver descriptor meta is shared between control and runtime.** `mysqlDriverDescriptorMetaFor` (`mysql/1-mysql/3-driver/src/core/descriptor-meta.ts`) and `sqliteDriverDescriptorMeta` are spread into both the control and the runtime drivers. Say that the shared meta keeps `capabilities: []`, and that the runtime descriptor and instance set the driver's list, as PostgreSQL's `exports/runtime.ts:57, 180` do.
- **MariaDB's driver list.** Say whether `mariadbDriverCapabilities` is its own constant in `2-mariadb/3-driver/src/core/capabilities.ts`, and how the shared MySQL runtime driver instance carries it.

### P14. The blast radius is larger than the design names

These files are affected, and the design should say which of them are re-emitted and which stay as history:

- Introspection tests whose stub drivers answer only expected SQL: SQLite's `2-adapter/test/control-adapter*.test.ts` and MySQL's introspection tests. They now receive a version query.
- `packages/3-targets/mysql/3-live-tests` fixtures for MySQL and MariaDB.
- `examples/prisma-8-demo-mysql`, `-mariadb` and `-sqlite`, including their `prisma.config.ts` and READMEs.
- Upgrade-instruction fixtures `test/integration/test/upgrade-instructions/*/fixtures/*sqlite*/{before,after}`. The `before` directories are history and must not be re-emitted.
- The init quick-reference templates (`9-facade/src/init/init-quick-reference.md`) and `contractSample`.
- The api reports of `@prisma/orm-family-sql` (`CapabilityContributor`, `ContractInput`), `@prisma/orm-framework` (`ContractSourceContext`) and `@prisma/orm-target-{mysql,mariadb,sqlite}`.

Name `pnpm fixtures:check` as the check for the re-emitted set.

## Verdict

Not satisfied. P01 to P04 would let the slice land with goal 1 unmet in the types, or with an unannounced lockout of common MySQL setups, or with failures in PostgreSQL's own tests and target check. P05 to P14 are gaps that leave the builder guessing. Each has a concrete fix above, and none needs the design's direction to change.
