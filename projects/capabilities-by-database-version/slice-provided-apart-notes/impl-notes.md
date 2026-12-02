# Implementation notes: provided capabilities kept apart from required ones

## Phase 1: the framework, the SQL family and PostgreSQL

### Temporary steps that phase 2 replaces

- **MySQL, MariaDB and SQLite keep today's contracts by passing the adapter's list as the author's list.** The framework no longer adds the adapter's list to a contract, so each facade passes its adapter's current list itself, everywhere it builds a contract:
  - `defineContract`: SQLite's passes `sqliteAdapterCapabilities` as `requiredCapabilities`; `createMysqlDefineContract` takes a `requiredCapabilities` option (and a third type parameter `Capabilities`), which MySQL fills with `mysqlAdapterCapabilities` and MariaDB with `mariadbAdapterCapabilities`. The contract's type therefore still lists the adapter's keys.
  - `defineConfig` for a Prisma schema: `MysqlConfigComponents` gains `requiredCapabilities`, which MySQL and MariaDB fill with their adapter's list and pass to `prismaContract`; SQLite's `defineConfig` passes `sqliteAdapterCapabilities`.
  - SQLite's `prisma-tables.config.ts` passes `sqliteAdapterCapabilities` to `prismaContract`, so Prisma's own tables keep their list until decision 13 sets it to `[]`.
  - SQLite configs that use the framework's `defineConfig` with `prismaContract` (the `default-date-time-sqlite` parity config and the CLI journeys' `prisma.config.sqlite.psl.ts`) pass `sqliteAdapterCapabilities`.
  - The two ORM-client fixtures that require less than the adapter's list (`without-returning-sqlite`, `connect-without-returning-sqlite`) used to shrink the control adapter's `capabilities`, which no longer exists. Their configs now replace the facade's contract source with `prismaContract(..., { requiredCapabilities })` holding the shrunk list, so their emitted contracts are unchanged. Phase 2 can write the entry `{ path, requiredCapabilities }` instead.
  - Integration-test sources that load a SQLite Prisma schema through `prismaContract(...).source.load(...)` pass `sqliteAdapterCapabilities` (they received it from the stack before).
  - `sqlContextInput(context, list)` callers on SQLite and MySQL stacks pass the adapter's list, not "the row and driver keys minus the four removed keys" that decision 14 describes: the rows, driver lists and the removal of the four keys arrive in phase 2, and passing the full list now keeps the TypeScript-and-Prisma-schema parity tests comparing equal lists. Phase 2 replaces each with `[...<row>, ...<driver>]`.
  - The runtime adapter descriptors of MySQL, MariaDB and SQLite carry their adapter's current list (`createMysqlRuntimeAdapterDescriptor` takes a `capabilities` option), so the client's connection check sees what it saw before. Phase 2 sets the adapters to `[]` and moves `conn.interactiveTransactions` to the drivers.
- The public exports `mysqlAdapterCapabilities`, `mariadbAdapterCapabilities` and `sqliteAdapterCapabilities` stay until phase 2 removes them, because the temporary steps above use them.

### Departures from the design, with reasons

- **`sqlContextInput` callers that built their context by hand.** Decision 14 says PostgreSQL callers pass `[]`. Many PostgreSQL tests build a context by hand with `capabilities: ['db.scalarList']` and relied on it to allow scalar lists; they now pass `['db.scalarList']` to `sqlContextInput`. This follows the decision's rule ("pass the keys it received before"), not its shorthand.
- **`SqlSchemaIR.databaseVersion` is declared, and set only when given**, as `annotations` is, so trees built without it carry no own `databaseVersion` property and existing snapshots and `toEqual` assertions are unchanged. Its type is `string | undefined` as the design says.
- **The shared comparison's row lookup uses `reduce`, not `findLastIndex`,** because the repository compiles against ES2022.
- **`defaultRequiredCapabilitiesOfReadySource(config, rebuild, refuse)`** takes the target refusal as a function, so a rebuilt source is refused for another target before the warning wraps it, in the order decision 2 gives. The warning for a rebuilt source reuses `warnWhenRequiredCapabilitiesDefaulted` with a predicate that is always true.
- **The editor test of PostgreSQL's default** used to spy on the inner source's `interpret` and read `context.capabilities`. That member is gone and the rebuilt source is a new object, so the test now interprets a schema through the wrapped source with a real context and checks the contract's list.
- **New public subpaths.** `@internal/sql-contract/required-capabilities` and `@internal/family-sql/contract-entry-nodes` are imported by the PostgreSQL facade, which is published separately, so the shell `@prisma/orm-family-sql` publishes them (`publish-surface/src/shells.ts`). Their API report lines are added with the phase's API updates.
- **`ContractInput.adapter`** is typed `{ readonly types?: ComponentMetadata['types'] }`, reusing the framework's type for a component's `types`, rather than a new named type.

### Not done in this phase

- API reports (`api.txt`, `api-breaks.json`) and upgrade instructions are not updated yet (decision 15); the reports change again in phases 2 and 3.
- Docs (decision 16) are not updated yet.

## Phase 2 status at handover

Nothing in phase 2 has been built, typechecked or tested yet. Every file below was edited by hand and has not been compiled.

### Finished (written, not compiled)
- Version tables and range constants (decisions 4 and 5): `server-version.ts`, `server-version-range.ts` and their `exports/` entries for the MySQL, MariaDB and SQLite targets. Package exports, tsdown entries and `architecture.config.json` are registered. Rows: MySQL `'8.4'` (4 keys), MariaDB `'10.11'` (2 keys), SQLite `'3.38'` (7 keys). The constants are `MYSQL_MIN_SERVER_VERSION`/`MYSQL_NEWEST_VERSION`, `MARIADB_*`, `SQLITE_MIN_VERSION`/`SQLITE_NEWEST_VERSION`.
- Version readers (decision 6): `core/database-version.ts` in the MySQL and SQLite targets (`readMysqlVersionText`/`MYSQL_VERSION_QUERY`, `readSqliteVersionText`/`SQLITE_VERSION_QUERY`), exported from `./server-version`.
- MySQL signing hook and runner check (decision 8): `1-target/src/core/migrations/database-capabilities.ts` (`MysqlDatabaseVersions`, `mysqlDatabaseVersions`, `mysqlDatabaseCapabilitiesNotProvided`, `ensureMysqlDatabaseProvidesCapabilities`). The check runs in `MysqlMigrationRunner.execute` inside the lock, before the policy check, and marks the database unchanged. `createMysqlMigrationRunner(family, versions?)` and `createMysqlControlTargetDescriptor({ descriptorMeta, versions? })` take the versions. The control target implements `databaseCapabilitiesNotProvided`. MariaDB's control target passes `{ database: 'MariaDB', table: mariadbCapabilitiesByVersion }`.
- SQLite hook, runner check and descriptor factory (decision 8): `1-target/src/core/migrations/database-capabilities.ts`. The runner check runs after `ensureNoSpaceDeclaresReservedTable`, before the foreign-keys pragma. The post-apply `verifySqliteDatabaseSchema` now takes and passes the hook. `createSqliteControlTargetDescriptor(table?)` is exported from `./control`. `createSqliteMigrationRunner(family, table?)`. `sqliteActualSchema` (`withRecordKeyNames`) and `working-schema.ts`'s `mapTables` carry `databaseVersion`.
- Driver lists (decision 3): `core/capabilities.ts` and `exports/capabilities.ts` in the MySQL and SQLite drivers (`mysqlDriverCapabilities`, `sqliteDriverCapabilities`), registered as entry points. The runtime driver descriptors carry them with literal types: `MysqlRuntimeDriverDescriptor<TargetId>` is exported from `@internal/driver-mysql/runtime`. The `MysqlDriver` and `SqliteDriver` instances have `readonly capabilities`.
- Adapters (decision 3): MySQL's and SQLite's `core/capabilities.ts` are `Object.freeze([] as const)`. Their public exports are removed from `exports/adapter.ts`. MariaDB's `core/capabilities.ts` is deleted. The runtime adapter descriptors carry the empty list with a literal type, and `createMysqlRuntimeAdapterDescriptor` no longer takes a `capabilities` option.
- MySQL facade: `contract/contract-capabilities.ts` (`mysql8_4`, `mysqlDriver`), not yet exported from any entry. `contract/define-contract.ts` is rewritten: a `Required` type parameter, a required `requiredCapabilities`, validation by `requiredCapabilitiesFor` with the fix, and a `requiredCapabilitiesFix` option replacing phase 1's temporary `requiredCapabilities` option. The scripted edit is in `wip/mozart/p2-mysql-define-contract.py`.

### Half-done, file by file
- `packages/3-targets/mysql/2-mariadb/9-facade/src/contract/define-contract.ts`: still passes the removed `mariadbAdapterCapabilities` and the old third type parameter. It needs `requiredCapabilitiesFix(\`${moduleBase}/contract-builder\`, ['mariadb10_11', 'mariadbDriver'])` and two type parameters.
- `packages/3-targets/mysql/1-mysql/9-facade/src/config/define-config.ts` and `2-mariadb/9-facade/src/config/define-config.ts`: still use phase 1's `requiredCapabilities: mysqlAdapterCapabilities` / `mariadbAdapterCapabilities` (now removed exports). They need the contract entry types and refusals of decisions 9 and 10.
- `packages/3-targets/sqlite/9-facade/src/contract/define-contract.ts` and `src/config/define-config.ts`: still import the removed `sqliteAdapterCapabilities`. They need the same treatment.
- `packages/3-targets/sqlite/2-adapter/prisma-tables.config.ts`: still passes `sqliteAdapterCapabilities`; decision 13 wants `[]`.
- Tests still import the removed adapter lists (see the phase-1 list of `sqlContextInput` callers, the integration configs and the adapter pin tests). None has been updated for phase 2.

### Not started
- MySQL and SQLite introspection filling `databaseVersion`.
- MariaDB facade exports (`mariadb10_11`, `mariadbDriver`), and the facade exports from `/contract-builder` and `/config` for all three.
- Config entry types and refusals (decisions 9 and 10).
- `init` (decision 11).
- `MysqlStackProvides`, `MariadbStackProvides`, `SqliteStackProvides` and the `MysqlClientFactory` change (decision 12).
- Decision 13 (SQLite's Prisma tables with `[]` and their snapshot).
- Re-emitting contracts and fixtures, the `sqlContextInput` callers dropping the four keys, and stub drivers answering the version statement (decision 14).
- Pin tests for the tables, readers, hooks and runners, and the real-database tests.
- Possibly publish-surface subpaths for the new target and driver entries (`server-version`, `server-version-range`, `capabilities`), as phase 1 needed for its new entries.

### Last failing
Nothing has run in phase 2. The repository does not compile now, because the facades and tests import the removed adapter lists.
