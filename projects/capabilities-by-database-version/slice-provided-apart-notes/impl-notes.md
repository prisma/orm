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

## Phase 2: MySQL, MariaDB and SQLite

Built: decisions 3, 5, 6, 8, 9, 10, 11, 12, 13 and 14, with their tests. Upgrade instructions, API reports and docs (decisions 15 and 16) are phase 3.

### Departures from the design, with reasons

- **The two config-entry refusals live beside `requiredCapabilitiesFor`.** `prismaSchemaPathWithoutCapabilities(path, fix)` and `typescriptContractEntryWithCapabilities(path)` are in `@internal/sql-contract/required-capabilities`, not in each facade, because MySQL, MariaDB and SQLite give the same messages. PostgreSQL's facade keeps its own copy of the second message for now.
- **The list names come from the newest-version constants.** Each facade's `required-capability-lists.ts` builds `mysql8_4`/`mariadb10_11`/`sqlite3_38` from `<DB>_NEWEST_VERSION`, so a new row changes the name the refusal and `init` print in one place.
- **`MysqlClientFactory` takes its adapter and driver types as required type parameters.** A default would let a target built on MySQL forget them and lose the compile-time check silently. `MariadbStackProvides` and `MysqlStackProvides` exist as the design says; `mysql` and `mariadb` get the same check through the factory type.
- **SQLite has no `.mts`/`.cts`/`.tsx` refusal.** It never had one; such a string is a non-TypeScript path to its `defineConfig`, so it gets the Prisma-schema refusal. MySQL and MariaDB keep `typescriptContractNotTs` for an entry or string with those extensions.
- **Tests that pass a variable `.ts` path build it as `` `${resolve(...)}.ts` as const ``,** because the entry type takes a `.ts` string only as the template literal type.
- **The adapters' pin tests ("unchanged within a major") are replaced by `capabilities.test.ts` in each adapter and driver,** which pin the adapter's `[]` and the driver's `conn.interactiveTransactions`; the rows are pinned by `server-version.test.ts` in each target.
- **Example migration snapshots are rewritten.** Decision 14 says migration snapshots are history and keep their lists. `pnpm fixtures:check` runs `migrations:regen:examples`, which rewrites the snapshot of each example's newest migration (its storage hash is the current contract's) with the re-emitted list and profile hash, and fails on any difference. Keeping the old snapshot would fail that check in CI, so the example snapshots `51b96fc…` of `prisma-8-demo-mysql` and `-mariadb` carry the new list. Their storage hashes do not change. SQLite's Prisma-tables snapshot is rewritten as decision 13 says; its `ops.json` and `migration.json` were rewritten only in formatting by the regeneration and are restored.
- **The signing check on SQLite is tested through the family's `verifySchema` against a real database file,** which is what `db sign` and `db verify` call. That the CLI shows no drift advice for this code is the framework's behaviour, already tested for PostgreSQL in the CLI's tests.
- **The SQLite adapter README still names `sqliteAdapterCapabilities`.** Docs are phase 3.

