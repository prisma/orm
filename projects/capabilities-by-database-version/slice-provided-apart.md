# Slice: every database keeps provided capabilities apart from required ones, as PostgreSQL does

## Why

A capability is a yes-or-no fact that a database version or a connection **provides** and a contract **requires** ([ADR 335](../../docs/architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)). On PostgreSQL the contract requires exactly the list its author writes, such as `[...postgres17, ...postgresDriver]`. Signing checks the `db.` keys against the database's version, and the client checks the `conn.` keys against its connection.

MySQL, MariaDB and SQLite still work the release-candidate way. Each adapter declares one fixed list that mixes database facts and connection facts, and every contract requires that whole list although its author never wrote it. Nothing reads the database's version, and signing checks nothing.

Five places add what components provide to what a contract requires:

1. The control stack joins the target's and adapter's lists and hands them to the contract source as `context.capabilities` (`packages/1-framework/1-core/framework-components/src/control/control-stack.ts` ~775). The SQL Prisma schema and Prisma 7 sources use it as the required list when the author wrote none, and add it to the author's list when they did (`contract-psl/src/provider.ts` ~116-119, `contract-prisma7/src/provider.ts` ~190-193).
2. `enrichContract` adds the target's and adapter's lists again after the source returns (`packages/1-framework/3-tooling/cli/src/control-api/contract-enrichment.ts`).
3. The SQL family's `buildContract` adds the target pack's list (`packages/2-sql-family/2-authoring/contract-ts/src/build-contract.ts` ~539-544).
4. `requiredCapabilitiesOf` adds the adapter contributions a facade passes (`contract-ts/src/contract-lowering.ts` ~1427-1433). The MySQL, MariaDB and SQLite facades pass their adapter's list.
5. The contract's type does the same: `DerivedCapabilities` (`contract-ts/src/contract-types.ts` ~99-120) types `requiredCapabilities` as the target pack's keys, the adapter's keys and the author's keys.

On PostgreSQL all five add nothing, because its components declare nothing at the control plane. That is a convention, not a guarantee: any component that declares a list makes it a requirement of every contract again.

The PostgreSQL design is the reference. After this slice every SQL database works as PostgreSQL does, and no code can add a provided capability to a contract.

## Goal

1. A contract requires exactly the list its author wrote, in its value and in its type, on every database. No code adds a provided capability to a required list, and the types leave no place to declare one where nothing reads it.
2. Each SQL database declares what it provides in the same places as PostgreSQL: the target holds a table of what each database version provides (`db.` keys), the driver declares what its connection provides (`conn.` keys), and the adapter declares nothing.
3. Each SQL facade exports those lists, takes the author's list in the same places as PostgreSQL's, and `init` writes it.
4. Signing and the migration runner check the database's version against the contract's `db.` keys on every SQL database, with the same finding kinds and wording as PostgreSQL.
5. The client checks its connection against the contract's `conn.` keys at compile time and at start on every SQL database, as PostgreSQL's does.

## Non-goals

- **MongoDB's product behaviour does not change.** No MongoDB capability exists: nothing declares one, nothing reads one, and every MongoDB contract stores an empty list. It already meets goal 1. A list the author must write would have to be empty, and PostgreSQL refuses an empty list because an empty list means it was forgotten. When MongoDB gains its first capability (transactions, which need a replica set, are planned), it follows this design: the target or driver declares it, the facade exports it, the author lists it, and the Mongo family gains a signing check. MongoDB's code changes only where decision 1 removes a framework member it sets: its target and driver descriptor metas and its public pack type `MongoTargetPack` (`mongo/1-target/src/exports/pack.ts` ~14, `readonly capabilities: readonly []`) drop `capabilities`, and its tests that set `capabilities` on a context drop it.
- **No `prisma7Schema`, and no ready `ContractConfig` in `defineConfig`, for MySQL, MariaDB or SQLite.** Their `defineConfig` takes a contract path today, three type tests pin that, and no user-facing function produces a ready config for them. Prisma 7 migration is not a capability feature.
- **No `init` for MariaDB.** It has none today.
- **No release-candidate default for MySQL, MariaDB or SQLite.** See decision 10.
- **No detection of the wrong database family,** such as the MySQL facade connected to a MariaDB server. Recorded in [the open items](../../docs/follow-ups.md).
- **No connect-time check of the database's version,** on any database. The signature is the check of the database (ADR 335).
- **No change to the stored format, the hash rules or the format version.** Only what MySQL, MariaDB and SQLite contracts list, and so their profile hashes, change.

## Decisions

Each is our current best judgment with its reason. A reviewer or the building session may reopen any of them with evidence, and must say so in the pull request if it does.

### 1. No code adds a provided capability to a contract (framework domain change)

**Removed from the framework** (`packages/1-framework`):

- `ControlStack.capabilities` (`control/control-stack.ts` ~114, ~775) and `ContractSourceContext.capabilities`, with every writer: `cli/src/control-api/operations/load-contract-source.ts` ~338, `language-server/src/config-resolution.ts` ~129, `psl-parser/src/bind-psl-schema.ts` ~28.
- `enrichContract`'s addition. It keeps writing extension pack metadata and keeps computing the profile hash, from the contract's own `requiredCapabilities` only. Its doc comment says so.
- `ComponentMetadata.capabilities` (`shared/framework-components.ts` ~21) and the bars `capabilities?: never` on `ExtensionPackRef` (~271) and `ExtensionDescriptor` (~386). Control descriptors, pack refs and extensions then have no `capabilities` member at all, so a component cannot declare one where nothing reads it. The doc comment at ~19 goes with it.
- `unionCapabilityKeys` (`shared/capabilities.ts`) and its export from `exports/components.ts`.

Runtime **target** descriptors lose the member too (each target's `descriptor-meta-runtime.ts` declares `capabilities: []` today, PostgreSQL's, MySQL's, MariaDB's, SQLite's and MongoDB's), because no code reads a target descriptor's capabilities at run time; the target's table is read by its control descriptor only.

**Kept and moved in the framework:** `capabilities` becomes a member of the runtime adapter and runtime driver descriptor types only (`execution/execution-descriptors.ts`), as `readonly capabilities?: readonly string[]`, documented as what that component provides, read by the client's connection check, and never added to a contract. `capabilityKeysDeclaredBy` stays for the connection check. `AdapterProfile.capabilities` stays.

**Removed from the SQL family:**

- `buildContract`'s addition of `definition.target`'s list; it de-duplicates and sorts the author's list with a `Set` and `compareCodeUnits`.
- `requiredCapabilitiesOf`'s addition of the adapter's list.
- The type-level addition: `DerivedCapabilities` becomes `readonly DefinitionRequiredCapabilities<Definition>[]`; `ExtractPackCapabilities` is removed. `DefinitionAdapter` stays, because it also feeds the adapter's aggregate types (`contract-types.ts` ~167).
- `CapabilityContributor` (`contract-definition.ts` ~330, public in `@prisma/orm-family-sql`). `ContractInput.adapter` (`contract-dsl.ts` ~2222) is typed as an object with the optional `types` member that the aggregate-descriptor extraction reads (`contract-types.ts` ~147), and no `capabilities` member; MySQL's `MysqlDefineContract<…, Adapter …>` constrains `Adapter` the same way. The doc comments at `contract-dsl.ts` ~2221-2225 and `contract-definition.ts` ~338 are rewritten to say the list is the author's alone.
- The `capabilities` member of every `*AdapterContractContributions` object; they keep `types`.
- The Prisma schema and Prisma 7 sources use `options.requiredCapabilities`, and an empty list when it is undefined.

**Every control descriptor's `capabilities: []`** in every target, adapter and driver (PostgreSQL's included) is deleted, since the member no longer exists. Shared descriptor meta that is spread into both a control and a runtime descriptor (`mysqlDriverDescriptorMetaFor`, `sqliteDriverDescriptorMeta`, each target's `descriptor-meta-runtime.ts`) has no `capabilities`; the runtime driver descriptor and the runtime adapter descriptor add it, as PostgreSQL's `3-driver/src/exports/runtime.ts` ~57, ~180 does.

Why: the five additions are the only ways a provided capability can become a requirement. Removing them, and the member nothing would read, makes "a contract requires only what its author wrote" a property of the types, not a convention. This changes the framework domain, which the repository's rule reserves for the operator; it removes code and narrows types, and adds nothing.

### 2. The PostgreSQL release-candidate default reaches the source as its option

Today a ready `prismaContract(...)` or `prisma7Contract(...)` built with no list gets PostgreSQL's default list because the facade rewrites `context.capabilities` (`9-facade/src/config/required-capabilities-not-listed.ts`, `withDefaultCapabilities`, `sourceWithDefaultCapabilities`). With `context.capabilities` gone:

- `recordSourceGivenNoCapabilities(source)` becomes `recordSourceGivenNoCapabilities(source, rebuild)`, recorded in a `WeakMap` from the source to `rebuild: (requiredCapabilities: RequiredCapabilities) => ContractConfig`, kept on `globalThis` under a **new** symbol key, `prisma.orm.sql.contractSourcesGivenNoCapabilitiesRebuild`, so a copy of the package that still expects the old `WeakSet` key does not collide with it. `prismaContract` records `(list) => prismaContract(path, { ...options, requiredCapabilities: list })`, and `prisma7Contract` the same with its own arguments.
- `isSourceGivenNoCapabilities(source)` becomes `rebuildOfSourceGivenNoCapabilities(source)`, returning the function or `undefined`.
- In the PostgreSQL facade's `define-config.ts`, a ready config whose source has a rebuild is handled in this order: rebuild it with `defaultRequiredCapabilities`, then wrap the rebuilt config with `refuseOtherTargetOnLoad`, then with the existing warning. `withDefaultCapabilities` and `sourceWithDefaultCapabilities` are removed.
- A test shows that a ready source built for another target with no list is still refused with `CONTRACT.TARGET_MISMATCH`.

Every one of these keeps its "Prisma 8.0 removes it" doc comment. Only PostgreSQL uses the record. Behaviour for the user is unchanged: same default, same warning, in emit and in the editor.

### 3. Who declares what, on each SQL database

| Fact | Declared by | PostgreSQL | MySQL | MariaDB | SQLite |
| --- | --- | --- | --- | --- | --- |
| What each database version provides (`db.`) | Target | `postgresCapabilitiesByVersion` | `mysqlCapabilitiesByVersion` | `mariadbCapabilitiesByVersion` | `sqliteCapabilitiesByVersion` |
| What the connection provides (`conn.`) | Driver | `postgresDriverCapabilities` | `mysqlDriverCapabilities` | MySQL's driver list | `sqliteDriverCapabilities` |
| Nothing | Adapter | `[]` | `[]` | `[]` | `[]` |

- Each table is in its target package's `src/core/server-version.ts`: `packages/3-targets/mysql/1-mysql/1-target`, `packages/3-targets/mysql/2-mariadb/1-target`, `packages/3-targets/sqlite/1-target`. Each has a `src/core/server-version-range.ts` beside it, importing nothing, as PostgreSQL's does.
- Each driver list is in its driver package's `src/core/capabilities.ts`, exported as `./capabilities`: `packages/3-targets/mysql/1-mysql/3-driver` and `packages/3-targets/sqlite/3-driver`. MariaDB's driver is MySQL's (`2-mariadb/3-driver` wraps `createMysqlRuntimeDriverDescriptor`, and its instance is `MysqlDriver`), so MariaDB has no driver list of its own: its facade exports MySQL's list under its own name (decision 5).
- The runtime driver descriptor and the runtime driver instance carry the driver's list (`readonly capabilities = mysqlDriverCapabilities` on `MysqlDriver`, and the same on the SQLite driver instance), as PostgreSQL's driver does, because the client's connection check reads the instance.
- Each adapter's internal `capabilities.ts` declares `Object.freeze([] as const)`, and its runtime profile carries it. The public exports `mysqlAdapterCapabilities`, `mariadbAdapterCapabilities` and `sqliteAdapterCapabilities` are **removed**, so code that spreads them stops compiling instead of silently losing every key. PostgreSQL keeps `postgresAdapterCapabilities` only as a release-candidate import path, as today.

### 4. The shape of a version table

Every SQL target's table has PostgreSQL's shape: a record from a version to the list that version provides. The type moves from PostgreSQL's `1-target/src/core/server-version.ts` to `packages/2-sql-family/1-core/contract/src/capability-providers.ts`, beside `DatabaseCapabilities`, and widens its key:

```ts
/** For each version a target supports, the database capabilities that version provides. A key is a whole major version (`15`) or `major.minor` (`'8.4'`). */
export type CapabilitiesByVersion = Readonly<Record<number | `${number}.${number}`, DatabaseCapabilities>>;
```

Each table is declared `as const` and `satisfies Record<<Database>Version, DatabaseCapabilities>`, where `<Database>Version` is the union of its supported versions in its `server-version-range.ts`, as PostgreSQL's is today (`PostgresVersion`). So each row keeps its literal keys, a missing or extra version is a type error, and the facade exports a row by indexing the table: `export const mysql8_4 = mysqlCapabilitiesByVersion['8.4']`, as `postgres17 = postgresCapabilitiesByVersion[17]` is today. A type test per facade shows the export's type is the union of its literal keys, not `` `db.${string}` ``. PostgreSQL's table, its exports and every existing lookup such as `postgresCapabilitiesByVersion[18]` are unchanged.

The shared comparison (decision 7) reads a table's versions from its keys: it parses each key with `parseDatabaseVersion` (`15` → `[15]`, `'8.4'` → `[8, 4]`) and orders them by version. A row's label in finding data is its key as written, as a number when the key is a whole number: PostgreSQL's findings stay numeric (`firstVersion: 16`, `oldestSupported: 15`), the others are strings (`'8.4'`).

### 5. The rows, the constants and the export names

Each table starts with one row: the version the README, CI and tests support today. No measurement shows any capability differing between versions, so a row is added only when a feature needs a newer version, as on PostgreSQL.

| Database | Key | Keys | Why this version |
| --- | --- | --- | --- |
| MySQL | `'8.4'` | `db.defaultInInsert`, `db.jsonAgg`, `db.jsonAggWithoutTruncation`, `db.outerReferencesInDerivedTables` | The README says "MySQL 8.4 and later"; CI and docker-compose run `mysql:8.4`. |
| MariaDB | `'10.11'` | `db.defaultInInsert`, `db.jsonAgg` | The README says "MariaDB 10.11 and later"; CI runs `mariadb:10.11`. |
| SQLite | `'3.38'` | `db.insertOnConflictSkip`, `db.insertOnConflictTarget`, `db.insertOnConflictWithoutTarget`, `db.jsonAgg`, `db.jsonAggWithoutTruncation`, `db.outerReferencesInDerivedTables`, `db.returning` | Prisma's own tables use the `->` operator, which SQLite added in 3.38. |

`db.limit`, `db.orderBy`, `db.foreignKeys` and `db.enums` are removed: no source reads them as capabilities (every `db.enums` in source is the client's `db.enums` accessor), and PostgreSQL's table dropped the same keys for the same reason. `db.jsonAggWithoutTruncation` stays on MySQL because MySQL's renderer sets the needed session variable per statement, a fact of MySQL 8.4 with Prisma's renderer.

Each driver provides `conn.interactiveTransactions`: the MySQL driver holds a connection for a transaction, and the SQLite driver on `node:sqlite` runs `BEGIN` and savepoints on its one connection.

The SQLite floor is not a version the tests run: CI's Node 24.22 bundles SQLite 3.53. A floor at the tested version would refuse the SQLite of earlier Node 24 releases, which Prisma supports. ADR 222 says a floor is a version the tests run; this departure is recorded in ADR 222 as a gap to close before the SQLite packages leave Early Access, as ADR 222 already does for MongoDB.

**Constants,** in each `server-version-range.ts`, which imports nothing: the version union (`MysqlVersion = '8.4'`, `MariadbVersion = '10.11'`, `SqliteVersion = '3.38'`) and the oldest and newest versions, named as PostgreSQL's and MongoDB's are for databases with a server (`POSTGRES_MIN_SERVER_VERSION`, `MONGO_MIN_SERVER_VERSION`): `MYSQL_MIN_SERVER_VERSION = '8.4'`, `MYSQL_NEWEST_VERSION = '8.4'`, `MARIADB_MIN_SERVER_VERSION = '10.11'`, `MARIADB_NEWEST_VERSION = '10.11'`, and for SQLite, which has no server, `SQLITE_MIN_VERSION = '3.38'`, `SQLITE_NEWEST_VERSION = '3.38'`. A test in each target checks that the table's oldest and newest keys are these constants, and pins each row's keys as literals, as PostgreSQL's does. PostgreSQL's constants are unchanged.

**Export names.** Each facade exports each row's list under the database's name followed by its label with `_` for the dot, and the driver's list under the database's name followed by `Driver`. The underscore keeps the dot's meaning: `mysql84` could read as version 84.

| Facade | Row exports | Driver export |
| --- | --- | --- |
| `@prisma/orm-postgres` | `postgres15` … `postgres18` (unchanged) | `postgresDriver` (unchanged) |
| `@prisma/orm-mysql` | `mysql8_4` | `mysqlDriver` |
| `@prisma/orm-mariadb` | `mariadb10_11` | `mariadbDriver` (MySQL's driver list) |
| `@prisma/orm-sqlite` | `sqlite3_38` | `sqliteDriver` |

They are exported from each facade's `/contract-builder` and `/config` entry points, as PostgreSQL's are. ADR 335's sentence that "a target whose features arrive in patch releases exports a function that returns a version's list" is removed: SQLite's features arrive in minor releases, but a row is added only when a feature needs one, so the names stay few, and one way of exporting lists for every database is simpler for authors.

### 6. Reading the database's version

PostgreSQL reads `server_version_num`, a number, unchanged. MySQL, MariaDB and SQLite have no number in SQL, so each reads its version text, and one parser in the SQL family reads it.

| Database | Statement | Example text | Parsed `version` | `label` |
| --- | --- | --- | --- | --- |
| MySQL | `SELECT VERSION()` | `8.4.3-log` | `[8, 4, 3]` | `'8.4.3'` |
| MariaDB | `SELECT VERSION()` | `10.11.6-MariaDB-1:10.11.6+maria~ubu2204` | `[10, 11, 6]` | `'10.11.6'` |
| SQLite | `SELECT sqlite_version()` | `3.53.4` | `[3, 53, 4]` | `'3.53.4'` |

- **Reader:** one per target, in `1-target/src/core/database-version.ts`, exported for the adapter: `readMysqlVersionText(queryable): Promise<string | undefined>` with `MYSQL_VERSION_QUERY = 'SELECT VERSION()'`, and `readSqliteVersionText` with `SQLITE_VERSION_QUERY = 'SELECT sqlite_version()'`. MariaDB uses MySQL's. The adapter's introspection and the target's runner both call it, as PostgreSQL's `readPostgresServerVersionNumber` is shared.
- **Parser:** `parseDatabaseVersion(text: string): { version: readonly number[]; label: string } | undefined` in `packages/2-sql-family/9-family/src/core/diff/database-capabilities-not-provided.ts`, matching `^(\d+)(?:\.(\d+))?(?:\.(\d+))?`, the label being the matched numbers joined by dots. It reads both a database's version text and a table's keys. A database's text that does not match is the `version-not-read` finding.
- **On the tree:** `SqlSchemaIR` gains the optional member `databaseVersionText?: string | undefined`, the text as the database reported it. The key is absent for a tree derived from a contract or read from a database that reported no version, as the constructor sets it only when the input has one, so a tree built by code written for an earlier release, without a version reading, is still a valid tree and still type-checks. `SqlSchemaIRInput` gains it as optional too. MySQL's and SQLite's introspection fill it (MariaDB's goes through MySQL's). Every place that rebuilds an introspected `SqlSchemaIR` carries it: SQLite's `diff-database-schema.ts` ~168 and `working-schema.ts` ~159; places that build a tree from a contract or an empty tree leave it `undefined`. It takes no part in `isEqualTo` or `children()`, so it never shows as a schema difference.
- **SQLite's version is the library's.** SQLite has no server: `sqlite_version()` reports the library linked into the process that opens the file. Signing checks the library of the process that signs, not of the application. This is accepted: Node 24, the minimum Prisma supports, bundles a SQLite newer than 3.38, so the check catches what matters, a Node linked to an older system SQLite. ADR 335 records it.
- **ADR 335's rule** "the adapter reads the version as the number `server_version_num`, never from display text" becomes: a target reads a number where the database reports one, and otherwise the leading version numbers of its version text, and refuses text it cannot read.

### 7. One shared comparison

PostgreSQL's comparison (`1-target/src/core/database-capabilities-not-provided.ts`) moves to the SQL family as `databaseCapabilitiesNotProvidedByVersion`, in `packages/2-sql-family/9-family/src/core/diff/database-capabilities-not-provided.ts`, exported from `@internal/family-sql/control` with `parseDatabaseVersion`. It takes:

```ts
{
  readonly database: string; // 'PostgreSQL', 'MySQL', 'MariaDB', 'SQLite'
  readonly table: CapabilitiesByVersion;
  readonly required: readonly string[]; // the contract's requiredCapabilities
  readonly databaseVersion: { readonly version: readonly number[]; readonly label: string } | undefined;
  readonly versionQuery: string;
}
```

It returns the framework's `DatabaseCapabilitiesNotProvided | undefined` with the existing four finding kinds and PostgreSQL's rules: only `db.` keys are compared; a key no row provides is `unrecognized-capabilities`; a version older than the oldest row is `older-than-supported` whatever the contract requires; a version newer than the newest row is read with the newest row; capabilities the version's row lacks are `missing-capabilities`, each with the label of the oldest row that provides it, ordered by version; an `undefined` version is `version-not-read`. Versions compare part by part, a missing part counting as 0, so `[8, 4, 3]` reads with row `'8.4'`, and `[15, 4]` with row `15`. A row's label is decision 4's.

PostgreSQL keeps its functions as thin wrappers with their current signatures: `postgresDatabaseCapabilitiesNotProvided({ capabilities, table, serverVersionNumber })` converts `serverVersionNumber` to `{ version: [major, minor], label: versionText(...) }` and calls the shared function; `postgresDatabaseCapabilitiesNotProvidedByTable` stays as it is. PostgreSQL's finding data and messages do not change, except the one wording change below. The shared function gets its own unit tests, with a table whose rows differ.

**One framework wording change:** the `version-not-read` text says "Check that the connection reaches a {database} database" instead of "a {database} server", since SQLite has none. This changes PostgreSQL's text too, and its test that asserts it (`verdict-database-capabilities.test.ts` ~106) is updated. No other framework type or text changes. The `older-than-supported` text ("Upgrade the database to SQLite 3.38 or later") stays; ADR 335 says what upgrading means for SQLite.

### 8. Signing and the runner on MySQL, MariaDB and SQLite

- **Signing.** Each target's control descriptor implements the SQL family hook `databaseCapabilitiesNotProvided({ contract, schema })`: it parses `schema.databaseVersionText` and calls the shared function with its table. `db verify` and `db sign` reach it through the family's `verifySchema` (`family-sql/src/core/control-instance.ts` ~617-621, ~965-973), and fail with `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED` and no drift advice, as on PostgreSQL.
- **SQLite's check after applying.** SQLite's runner verifies the app space after applying through `verifySqliteDatabaseSchema` (`diff-database-schema.ts` ~60-71, called from `runner.ts` ~181), which passes `databaseCapabilitiesNotProvided: undefined`. It passes the target's hook instead.
- **The runners' check before applying.** Each runner reads the version once with its target's reader and checks every contract space before any space's operations run, failing with `MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED` and sending nothing that changes the database, as PostgreSQL's does (`postgres/1-target/src/core/migrations/runner.ts` ~371-377, before the policy check). MySQL and MariaDB: in `MysqlMigrationRunner.execute`, before the existing database-policy check (`mysql/1-mysql/1-target/src/core/migrations/runner.ts` ~102-123). SQLite: in its runner's `execute`, directly after `ensureNoSpaceDeclaresReservedTable` (~235) and before `readForeignKeysEnabled` and `PRAGMA foreign_keys = OFF`, so a refusal needs no restore.
- **Tables for tests.** `createMysqlMigrationRunner` and `createMysqlControlTargetDescriptor` (`mysql/1-mysql/1-target/src/core/control-target.ts` ~51) take an optional table, defaulting to the target's, as `createPostgresMigrationRunner` does. On MySQL, MariaDB and SQLite, a control target descriptor passes its table both to its signing hook and to every runner it creates. PostgreSQL's descriptor is unchanged: its tests pass a table to `createPostgresMigrationRunner` directly. SQLite's descriptor is built in a module-private function today; it is exported from the target's internal `./control` entry as `createSqliteControlTargetDescriptor(table?)`, and the default descriptor is that function's result. Tests against a real database build the descriptor with a table whose oldest row is newer than the server. MariaDB passes its own table and name through MySQL's factories.

### 9. What the author writes

Each SQL facade takes the list where PostgreSQL's does:

- **TypeScript contract:** `defineContract({ requiredCapabilities: [...mysql8_4, ...mysqlDriver], … })`. The facades stop omitting `requiredCapabilities` from the input type (MySQL's and SQLite's `define-contract.ts` ~71) and stop passing the adapter's list. The literal type flows into the contract's type.
- **Prisma schema contract:** the config's `contract` is `` `${string}.ts` `` (a TypeScript contract, which lists its capabilities in `defineContract`) or an entry typed generically over its path, as PostgreSQL's `ContractEntry` is: a path ending in `.ts` takes `requiredCapabilities?: never`, and any other path (a Prisma schema, a folder or a glob) takes `readonly requiredCapabilities: RequiredCapabilities`, required. These replace today's `contract: string`. A string ending in `.mts`, `.cts` or `.tsx` keeps today's refusal (`typescriptContractNotTs`).
- **Types:** `requiredCapabilities` is a **required** property in both, unlike PostgreSQL's optional one, so a project that has not added it fails typecheck at the line to change.

### 10. Refusals, and no release-candidate default

These packages are Early Access, which allows a breaking change in any release (ADR 330). So they get the state PostgreSQL reaches at 8.0, not its stopgap: no default, no warning, and a missing list is refused. A stopgap here would be built and then removed within weeks.

PostgreSQL's `requiredCapabilitiesFor(list, where)` moves to `packages/2-sql-family/1-core/contract/src/required-capabilities.ts`, exported as `@internal/sql-contract/required-capabilities`, throwing `CONTRACT.ARGUMENT_INVALID` through the SQL family's `contractError` (`sql-contract/src/contract-errors.ts`). Its checks and messages are unchanged, and it gains an optional third argument `fix: { readonly line: string; readonly imports: string }`, appended to the "missing" and "empty" messages as "Write this {where}, with its import:\n\n{line}\n\n{imports}". Beside it, `requiredCapabilitiesFix(module: string, lists: readonly string[])` builds `fix` as plain strings (`requiredCapabilities: [...mysql8_4, ...mysqlDriver]` and `import { mysql8_4, mysqlDriver } from '@prisma/orm-mysql/config';`), so `defineContract`'s import path does not load `@internal/ts-render`.

**This reverses one point of the 2026-11-27 direction** ("The refusal shows no example; the docs say what to write"). That point was made for PostgreSQL, where a missing list gets a default and a warning that already prints the line. On these databases the refusal is the first thing every upgraded project meets, on every command and in the editor, so printing the line saves each user a trip to the docs. PostgreSQL calls `requiredCapabilitiesFor` without `fix` until 8.0; the plan's "Before 8.0" list gains the line: when the default is removed, PostgreSQL's refusal of a missing list passes `fix`, so every database refuses with the same message.

The MySQL, MariaDB and SQLite facades refuse, at run time for JavaScript callers and configs that bypass the types, all with `CONTRACT.ARGUMENT_INVALID`:

| Case | Message |
| --- | --- |
| `defineContract` with no or an empty list | `requiredCapabilitiesFor` with `where` = `in defineContract`, and `fix` from `requiredCapabilitiesFix('@prisma/orm-mysql/contract-builder', ['mysql8_4', 'mysqlDriver'])` |
| A Prisma schema entry with no or an empty list | `where` = `` beside the contract path '<path>' in the config `` (PostgreSQL's), `fix` with `@prisma/orm-mysql/config` |
| A non-list, or an entry that is not a string | `requiredCapabilitiesFor`'s existing messages |
| An entry whose path is a `.ts` file, with `requiredCapabilities` | PostgreSQL's: `The TypeScript contract "<path>" lists the capabilities it requires in defineContract. Remove requiredCapabilities from its contract entry in the config.` |
| A `contract` string that is not a TypeScript path | `A Prisma schema lists the capabilities it requires in the config. Replace contract: '<path>' with:\n\ncontract: { path: '<path>', requiredCapabilities: [...mysql8_4, ...mysqlDriver] }\n\n<import>` |

(MySQL's names shown; MariaDB and SQLite use theirs.) The language server reports these refusals as the config's error, as it reports PostgreSQL's.

### 11. `init`, and the pieces it shares

PostgreSQL's `9-facade/src/contract/required-capabilities-list.ts` (`RequiredCapabilitiesList`, `exportOf`, `CapabilityListModuleExports`) and the two entry classes in `9-facade/src/config/contract-entry-nodes.ts` that differ between databases only by module (`TypeScriptContractEntry`, `PrismaSchemaContractEntry`) move to the SQL family, parameterised by the module and the list names: `packages/2-sql-family/9-family/src/core/required-capabilities-list.ts` and `contract-entry-nodes.ts`, exported from a new entry point `@internal/family-sql/contract-entry-nodes`. It is in the **shared** plane, because the facades' `config/**` code, which is shared plane, imports it; it is registered in `architecture.config.json`, the package's `package.json` exports and its tsdown entries (`@internal/family-sql` already depends on `@internal/ts-render`). Every other new export in this slice (`@internal/sql-contract/required-capabilities`, `./capabilities` of the MySQL and SQLite drivers, SQLite's `createSqliteControlTargetDescriptor`) gets the same three entries in its own package, in the plane of the code that imports it. PostgreSQL passes `postgres<newest>` and `postgresDriver`; its Prisma 7 entry stays in its facade.

- **MySQL:** its init contribution writes `defineContract({ requiredCapabilities: [...mysql8_4, ...mysqlDriver] }, …)` for a TypeScript contract, and implements the init contribution's `contractEntry` member for a Prisma schema, writing `{ path, requiredCapabilities: [...mysql8_4, ...mysqlDriver] }`. Its quick-reference template and `contractSample` show the list.
- **SQLite:** the same with `sqlite3_38` and `sqliteDriver`.
- **MariaDB:** no init (non-goal).

### 12. The client's compile-time check

Each SQL facade's client factory constrains its options with a `<Database>StackProvides<TContract>` type built from the SQL runtime's `StackProvides`, its runtime adapter descriptor and its runtime driver descriptor, as `PostgresStackProvides` (`postgres/9-facade/src/runtime/stack-capabilities.ts`) and `postgres()` (`runtime/postgres.ts` ~94) do: `MysqlStackProvides`, `MariadbStackProvides`, `SqliteStackProvides`, each in its facade's `runtime/stack-capabilities.ts`. MySQL's shared `createMysqlClient` (`mysql/1-mysql/9-facade/src/runtime/mysql.ts` ~241-251) gains type parameters for the runtime adapter and driver descriptors. `mysql` and `mariadb` are annotated today with the public `MysqlClientFactory<TargetId>`, which carries no stack types, so `MysqlClientFactory` gains the same two type parameters and constrains its options with `StackProvides` over them; `mysql` and `mariadb` fill them with their concrete runtime descriptors. Each runtime adapter and driver descriptor is exported with its `capabilities` as a literal type (`as const`), as PostgreSQL's `exports/runtime.ts` ~49-50, ~179-180 are, so the check sees the keys. The run-time warning already runs for every SQL client through `SqlRuntimeBase`, and stays silent with the facade's own driver because the driver instance now carries `conn.interactiveTransactions`.

### 13. Prisma's own tables

Only PostgreSQL and SQLite have a contract space for Prisma's own tables; MySQL and MariaDB have none. SQLite's `2-adapter/prisma-tables.config.ts`, which uses the framework's `defineConfig`, passes `requiredCapabilities: []` to `prismaContract`, written out: its tables use no `@@check` and no scalar list, so they require nothing. The family's `prismaContract` does not refuse an empty list; only facades do. Its `contract.json`, `contract.d.ts` and the snapshot of its migration `20261201T1200_create_prisma_tables` are rewritten to the new list and profile hash, as prisma/orm#31316 did, because that snapshot ships as Prisma's own current state. ADR 335 notes that a contract space Prisma ships may require nothing, and that the runner's `older-than-supported` check still protects it.

### 14. Repository contracts, fixtures and tests

- Every current MySQL, MariaDB and SQLite contract, fixture and example in the repository is re-emitted with its author's list, written as `[...<row>, ...<driver>]` where the source can import the facade, and as the same keys in literals where it cannot. Storage hashes do not change. `pnpm fixtures:check` is the check for the re-emitted set.
- Migration snapshots in examples and users' projects are history and keep their lists. The `before` directories of upgrade-instruction fixtures (`test/integration/test/upgrade-instructions/*/fixtures/*/before`) are history and are not re-emitted.
- Known places: `examples/prisma-8-demo-mysql`, `-mariadb` and `-sqlite` (configs, contracts, READMEs); `packages/3-targets/mysql/3-live-tests` fixtures; the facades' tests that build contracts; the init templates.
- **Test helpers take the list explicitly.** `sqlContextInput(context, requiredCapabilities)` (`contract-psl/src/test.ts`) takes the list as a required argument. Every caller passes the keys it received before from the stack, minus the four keys decision 5 removes, so no test silently changes which code path it covers: SQLite callers pass the SQLite row and driver keys, MySQL and MariaDB callers theirs, PostgreSQL callers `[]`. This covers callers in the SQL family's packages, the facades' tests (MySQL's included) and `test/integration`, and callers of `contractSourceContextFromControlStack`. MongoDB tests that set `capabilities` on a context (`contract-prisma6/test/support.ts` ~34 and the sites passing `capabilities: []`) drop the member.
- Introspection tests whose stub drivers answer only expected SQL (SQLite's `2-adapter/test/control-adapter*.test.ts`, MySQL's introspection tests) answer the version statement.

### 15. Upgrades and the new refusal

- A user's stored contract needs no script: once they add the list and emit, it holds their list. A database signed before must be signed again with `prisma db sign`, because the profile hash changes.
- **The support floor becomes enforced.** Signing and `db migrate`, `db update` and `db init` refuse a server older than the first row, as on PostgreSQL. This newly refuses setups that work today without any check: MySQL 8.0, MariaDB before 10.11, Aurora MySQL 3 (`8.0.mysql_aurora…`), TiDB (`8.0.11-TiDB-…`), Vitess and PlanetScale (`8.0.x-Vitess`), and a server behind ProxySQL, which answers `SELECT VERSION()` itself unless `mysql-select_version_forwarding` is on. The README already states the floor, and PostgreSQL enforces its floor the same way, so this follows the stated support. No setting relaxes it (ADR 335). The upgrade instructions and the error reference entry for `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED` name these setups and the ProxySQL setting.
- New pending upgrade instructions, `required-capabilities-other-sql-databases`, for applications and for extension authors, through the `record-upgrade-instructions` skill: add `requiredCapabilities` (the exact line per database and per contract kind), replace a bare `.prisma` path with the entry, sign each database again, replace spreads of the removed adapter lists with the target and driver lists, replace `CapabilityContributor`, remove `capabilities` from control descriptors, pack refs and runtime target descriptors that a component author wrote (it no longer exists there; a runtime adapter or driver keeps it), and the setups now refused. `pnpm check:upgrade-coverage` passes.
- The API reports (`api.txt`, `api-breaks.json`) are updated, each break with its reason: `@prisma/orm-framework` (`ContractSourceContext`, `ControlStack`, `ComponentMetadata`, the runtime descriptors), `@prisma/orm-family-sql` (`CapabilityContributor`, `ContractInput`, the moved helpers), `@prisma/orm-postgres` (if its public types change), `@prisma/orm-mysql`, `@prisma/orm-mariadb`, `@prisma/orm-sqlite`, and `@prisma/orm-target-{postgres,mysql,mariadb,sqlite,mongo}`.

### 16. Docs

Docs change only where this slice makes them false, written so they hold for every database and name no package or tool beyond what the reader needs:

- **ADR 335:** the three rules apply to every SQL database; no code adds what components provide to a contract (replacing the paragraph about the merge at emit); the version-reading rule and SQLite's library version (decision 6); a contract space Prisma ships may require nothing (decision 13); the "Other targets" consequence becomes a short statement that MongoDB declares no capability yet and follows this design when it does; the sentence about a function per version is removed (decision 5); the floor is enforced for every database (decision 15).
- **ADR 222:** the oldest supported MySQL, MariaDB and SQLite versions, and the SQLite floor's departure from "a version the tests run".
- **Glossary:** "Capability" and "Adapter", where they say the other databases take a fixed list from their adapter.
- **`docs/reference/capabilities.md`:** the lists for each database and how to write them; its sentence saying no client check runs for MySQL, MariaDB and SQLite.
- **Subsystem and pattern docs:** `5. Adapters & Targets.md` (~183, ~266, ~393, ~408, ~431), `4. Runtime & Middleware Framework.md` (~906), `1. Data Contract.md` (~411), `docs/architecture docs/patterns/capability-gating.md` (~10), `docs/reference/extensions-glossary.md` (~60).
- **Doc comments:** `ConnectionCapabilities` in `sql-contract/src/capability-providers.ts`; the comments decision 1 names.
- **READMEs and quick references:** each facade's, and the MySQL, MariaDB and SQLite adapter READMEs.
- **The error reference** for `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED` and `MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED`, where it names only PostgreSQL, and the setups of decision 15.
- **`deferred.md`:** the entries "The other databases" and "A driver instance that does not declare its capabilities" are resolved by this slice and removed.

The `doc-review` skill's fact checker runs on the changed docs.

## Acceptance criteria

1. **Value.** A contract emitted through a config whose runtime adapter and driver declare keys stores only the author's list, for a TypeScript contract and a Prisma schema contract.
2. **Types.** `ContractSourceContext`, `ControlStack`, control descriptors, pack refs and `ContractInput.adapter` have no `capabilities` member (type tests). A type test shows a `defineContract` definition whose target and adapter objects carry extra keys has a contract type listing only the author's keys.
3. **PostgreSQL's stopgap.** A ready `prismaContract(...)` and `prisma7Contract(...)` built with no list still get the default list and the warning in emit and in the editor; one built for another target is still refused with `CONTRACT.TARGET_MISMATCH`.
4. **Declarations.** On MySQL, MariaDB and SQLite, the target's table is decision 5's, the driver declares `conn.interactiveTransactions` on its runtime descriptor and instance, and the adapter declares `[]`. Pinned by tests, with the range constants.
5. **Exports.** Each facade exports decision 5's names from `/contract-builder` and `/config`, each typed as the union of its literal keys (type tests).
6. **Emit.** On each, `requiredCapabilities: [...<row>, ...<driver>]` in `defineContract` and in a Prisma schema's config entry emits a `contract.json` whose list is exactly those keys, sorted.
7. **Refusals.** On each, every case of decision 10 is refused with its message, at run time; a missing list, a non-`.ts` string and a `.ts` entry with `requiredCapabilities` are type errors (type tests).
8. **Version reading.** The texts of decision 6's table parse to the versions and labels shown; unreadable text gives `version-not-read` naming the statement; SQLite's introspection and MySQL's fill `databaseVersionText`, and SQLite's rebuilt trees keep it.
9. **Shared comparison.** Unit tests with a table whose rows differ give each finding kind, with string labels; versions of different lengths compare as decision 7 says.
10. **Signing and migrating.** On each, against a real database (SQLite locally; MySQL and MariaDB in CI) with a table whose first row is newer than the server: `db sign` fails with `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED` and the `older-than-supported` text and no drift advice; `db migrate` fails with `MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED` before any change. With the real table and a contract requiring a key no row provides, `db sign` gives `unrecognized-capabilities`.
11. **PostgreSQL unchanged.** PostgreSQL's table, exports, finding data and messages are unchanged, except the `version-not-read` wording of decision 7; its other tests pass unchanged.
12. **Init.** MySQL's and SQLite's `init` write the list; the written projects emit and type-check.
13. **Client.** On each, a contract type that requires a `conn.` key the facade's driver does not provide, such as `conn.notProvided`, is a type error naming the key when passed to the client factory; a type test of `<Database>StackProvides` with a stub driver type does the same; the facade's own driver with `[...<row>, ...<driver>]` compiles and starts with no `CONTRACT.CAPABILITIES_NOT_PROVIDED` warning.
14. **Editor.** A MySQL project whose config lists the capabilities is interpreted by the language server with that list; one whose config lacks it reports decision 10's refusal, not a crash.
15. **Repository.** Every MySQL, MariaDB and SQLite contract in the repository holds its author's list; storage hashes are unchanged; `pnpm fixtures:check` passes.
16. **Records.** Upgrade instructions, API reports and docs of decisions 15 and 16 are in the pull request, and their CI checks pass.

## Testing

Run the test files the change touches, with typecheck and lint, through the machine's heavy-command lock. CI runs the whole suites, including the MySQL and MariaDB integration tests against real servers. Manual QA covers acceptance criteria 6, 7, 10 (SQLite against a real file), 12 and 13.
