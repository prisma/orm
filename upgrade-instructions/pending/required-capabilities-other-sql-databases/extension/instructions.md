---
changes:
  - id: other-sql-oldest-supported-version-enforced
    summary: |
      Signing, verifying and migrating now refuse a database older than MySQL 8.4, MariaDB 10.11 or SQLite 3.38, and a MySQL-compatible server that reports an older MySQL version, such as Aurora MySQL 3 or TiDB. Run an extension's tests against a supported version.
  - id: other-sql-contract-lists-required-capabilities
    summary: |
      A MySQL, MariaDB or SQLite contract now lists every capability it requires, and the list is required. A contract an extension ships or builds in its tests writes it in `defineContract`: `defineContract({ requiredCapabilities: [...mysql8_4, ...mysqlDriver] }, ...)`, with MariaDB's `mariadb10_11` and `mariadbDriver` or SQLite's `sqlite3_38` and `sqliteDriver`. A Prisma schema's config entry becomes `{ path, requiredCapabilities: [...] }`, and `prismaContract(path, options)` takes `requiredCapabilities` in its options. Then run `prisma contract emit` and sign each existing test database again with `prisma db sign --no-advance-ref`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '@prisma/orm-(?:mysql|mariadb|sqlite)/(?:config|contract-builder)[''"]'
        - '\bprismaContract\s*\('
  - id: components-declare-no-provided-capabilities
    summary: |
      No component adds what it provides to a contract's required capabilities any more. `ComponentMetadata` has no `capabilities` member, so control descriptors, pack descriptors and runtime target descriptors that declare one no longer type-check; runtime adapter and runtime driver descriptors keep it, for the client's connection check. `ControlStack` and `ContractSourceContext` have no `capabilities` member: a contract source takes its list from its own options and writes it to the contract's `requiredCapabilities`. `CapabilityContributor` and `unionCapabilityKeys` are removed, and `ContractInput.adapter` holds only `types`. A third-party target exports a table of what each version provides, and its facade a list per version and the driver's list, as the built-in targets do.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '\b(?:CapabilityContributor|unionCapabilityKeys)\b'
        - '\b(?:controlStack|stack|context|sourceContext|contractSourceContext)\.capabilities\b'
        - '\{[^}]*\bcapabilities\b[^}]*\}\s*=\s*(?:controlStack|stack|context|sourceContext|contractSourceContext)\b'
        - '(?<![\s\S])(?=[\s\S]*\b(?:(?:Sql)?Control(?:Target|Adapter|Driver|Extension)Descriptor|(?:Target|Adapter|Driver|Extension)PackRef)\b)(?=[\s\S]*\bcapabilities\s*:)'
  - id: other-sql-adapter-capability-exports-removed
    summary: |
      `mysqlAdapterCapabilities`, `mariadbAdapterCapabilities` and `sqliteAdapterCapabilities` are removed. Replace a spread of one with the database version's list and the driver's, such as `[...mysql8_4, ...mysqlDriver]`. The MySQL, MariaDB and SQLite adapters declare no capabilities; each driver declares `conn.interactiveTransactions`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\b(?:mysql|mariadb|sqlite)AdapterCapabilities\b'
  - id: other-sql-capability-keys-removed
    summary: |
      MySQL, MariaDB and SQLite contracts no longer list `db.limit`, `db.orderBy`, `db.foreignKeys` or `db.enums`. Nothing read them as capabilities. Remove any code that reads or writes them.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '[''"]db\.(?:limit|orderBy|foreignKeys|enums)[''"]'
---

# MySQL, MariaDB and SQLite contracts list the capabilities they require

Do these changes in the order below. Start with the version of the databases the extension's tests run against.

## `other-sql-oldest-supported-version-enforced`

`prisma db sign`, `db verify`, `db migrate`, `db update` and `db init` read the database's version and refuse one older than MySQL 8.4, MariaDB 10.11 or SQLite 3.38. A MySQL-compatible server is judged by the MySQL version it reports: Aurora MySQL 3 and TiDB report 8.0 by default and are refused, and so is a server behind ProxySQL when ProxySQL answers `SELECT VERSION()` itself. The app upgrade instructions of this change list each refused setup and its remedy.

Check the version the extension's tests and CI run against: `SELECT VERSION();` on MySQL and MariaDB, and `node -p process.versions.sqlite` for SQLite. Move them to a supported version before the other changes, since the tests sign and migrate their databases.

## `other-sql-contract-lists-required-capabilities`

A contract an extension ships, or builds in its tests, on `@prisma/orm-mysql`, `@prisma/orm-mariadb` or `@prisma/orm-sqlite`, lists every capability it requires. Each of these facades (the database's package, such as `@prisma/orm-mysql`) exports, from `/contract-builder` and `/config`, the list of its oldest supported version and its driver's list: `mysql8_4` and `mysqlDriver`, `mariadb10_11` and `mariadbDriver`, `sqlite3_38` and `sqliteDriver`.

Which keys to list depends on whose contract it is:

- **A contract the extension ships**, for its own tables: only the keys something the extension ships needs, such as `['db.returning']`, plus the driver's list if its own code calls `transaction()` with a callback. "An extension's own contract" below says how to decide.
- **A contract the tests build to stand in for an application's:** the version list and the driver list, as an application writes them. The examples below show this form.

```ts
import { defineContract, sqlite3_38, sqliteDriver } from '@prisma/orm-sqlite/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...sqlite3_38, ...sqliteDriver] },
  ({ field, model, type }) => ({
    // ...
  }),
);
```

- **A Prisma schema in the database's `defineConfig`:** the entry is `contract: { path: './prisma/contract.prisma', requiredCapabilities: [...sqlite3_38, ...sqliteDriver] }`.
- **A source built with `prismaContract`:** pass `requiredCapabilities` in its options. Without it the contract requires nothing. Loading accepts it, and each feature the ORM checks a capability for is refused or done another way when it is used: a prepared read with includes is refused, and an include loads with one query per relation.

  ```ts
  import { prismaContract } from '@prisma/orm-family-sql/contract-psl/provider';
  import { sqlite3_38, sqliteDriver } from '@prisma/orm-sqlite/config';

  prismaContract('./prisma/contract.prisma', {
    // ...the options the config already passes
    requiredCapabilities: [...sqlite3_38, ...sqliteDriver],
  });
  ```

- **What is refused:** a contract without the list in the facade's `defineContract` or a config entry fails to type-check, and a missing or empty list there is refused at run time with `CONTRACT.ARGUMENT_INVALID`. The SQL family's own `defineContract` (`@prisma/orm-family-sql/contract-ts/contract-builder`), on which facades are built, refuses neither: a contract it builds without a list requires nothing.

Then run `prisma contract emit` for each contract the extension ships, and commit what it writes. The contract's profile hash, the hash of its capability list, changes; its storage hash, the hash of its tables and columns, does not. Sign each test database that existed before the change again with `prisma db sign --no-advance-ref`, since its signature records the old profile hash. A test that creates its database with `prisma db migrate`, `db init` or `db update`, including a suite that creates a fresh database on each run, needs no change: the command signs it.

**An extension's own contract.** List a key only if something the extension ships fails on a database that lacks it: SQL the extension writes itself, or DDL in its own migrations. Whether a prepared read with includes is refused depends on the application's list, not the extension's. Code that only calls the ORM needs no key for the rest: the ORM writes its queries from the application's contract, so without a key an include still works, with one query per relation, and a multi-row insert is split. Add the driver's list, such as `...sqliteDriver`, only if the extension's own code calls `transaction()` with a callback.

Each database's package has a table of what each of its versions provides, one row per version: these are its version rows. A key can only be listed for a database whose rows provide it. What fails without each key:

| Key | Provided on | What fails on a database without it |
| --- | --- | --- |
| `db.defaultInInsert` | MySQL, MariaDB | SQL the extension writes with `DEFAULT` as a value in a multi-row `INSERT`. |
| `db.jsonAgg` | MySQL, MariaDB, SQLite | SQL the extension writes that aggregates rows into a JSON array (`JSON_ARRAYAGG`, or `json_group_array` on SQLite). |
| `db.outerReferencesInDerivedTables` | MySQL, SQLite | SQL the extension writes in which a derived table (a subquery in `FROM`) refers to a column of the outer query. |
| `db.jsonAggWithoutTruncation` | MySQL, SQLite | SQL the extension writes that relies on an oversized JSON array aggregate failing rather than being cut short. |
| `db.returning` | SQLite | SQL the extension writes with `RETURNING`. |
| `db.insertOnConflictSkip` | SQLite | SQL the extension writes with `ON CONFLICT DO NOTHING`. |
| `db.insertOnConflictTarget` | SQLite | SQL the extension writes with `ON CONFLICT (columns)`. |
| `db.insertOnConflictWithoutTarget` | SQLite | SQL the extension writes with `ON CONFLICT` and no columns. |

For example, an extension on SQLite whose own SQL reads back inserted rows with `RETURNING`, and needs nothing else, writes:

```ts
requiredCapabilities: ['db.returning'],
```

An extension on MySQL whose own SQL aggregates related rows with `JSON_ARRAYAGG` in a derived table that refers to the outer query writes:

```ts
requiredCapabilities: ['db.jsonAgg', 'db.jsonAggWithoutTruncation', 'db.outerReferencesInDerivedTables'],
```

Why only what it needs: an extension that ships its own contract is a separate contract space (a set of tables with its own contract and migrations in the application's database). `db sign` and the migration commands check every space's `db.` keys against the version the database reports, and refuse the database if that version does not provide one. So every key on the extension's list is a reason to refuse an application's database, and an application cannot filter a key out of an extension's list. If a later release of Prisma were to require a newer version for a key, only the extensions that list that key would refuse databases older than that version.

At run time, an extension's queries through the ORM run on the application's client and contract, so the application's list decides how they are written. The extension's list is only what signing and the migration commands check for its space. If it leaves out a key the extension needs, those commands do not refuse a database that lacks the feature. The extension's own SQL and migrations then fail with the database's error when they run, and its prepared reads with includes are refused if the application's list lacks the include keys.

An extension that needs no capability writes `requiredCapabilities: []` through the SQL family's `defineContract` (`@prisma/orm-family-sql/contract-ts/contract-builder`) or `prismaContract`. The facades' `defineContract` and `defineConfig` refuse an empty list; the family's accept it.

If the extension ships migrations, it keeps migration snapshots: copies of its contract that the migration history keeps, in `snapshots/<hash>/` (`contract.json` and `contract.d.ts`) directly under the migrations directory, beside the folders of the migrations themselves, not inside any of them. Run `prisma contract emit` with the CLI, not through the Vite plugin: only the CLI's emit rewrites the snapshot of the current contract with the new list. Commit that snapshot. If emit cannot rewrite it, it warns `MIGRATION.CONTRACT_SNAPSHOT_PROFILE_NOT_UPDATED`: restore that snapshot from version control and emit again.

When a later release of the extension changes its list, its space's profile hash changes. Running `prisma db sign --no-advance-ref` records the new list in each database's signature for that space, but no command fails without it: `db verify` and the client compare only the application space's profile hash. Say so in that release's upgrade notes.

Raise the extension's peer dependencies on `@prisma/orm-*` packages to this release, so an application cannot install it with an earlier one. An extension emitted by an earlier release lists keys this release removed, such as `db.limit`, and every application that installs it is refused at `db sign` and the migration commands.

The built-in PostgreSQL extension packs (citext, pgvector, PostGIS, Supabase) spread the whole `postgres15` list instead, even citext, which ships no tables. On PostgreSQL that costs little today, because every supported PostgreSQL server provides all of it. Do not copy that.

## `components-declare-no-provided-capabilities`

Read this section if your package defines any of:

- a target, an adapter or a driver;
- a contract source provider (code that reads a schema file into a contract, as `prismaContract` does);
- a control descriptor or pack descriptor that declares `capabilities`.

Otherwise skip it.

A contract's required capabilities are what its author writes. The control stack (the target, adapter, driver and extensions a config wires together for the CLI's commands), contract emit and the SQL family no longer add the target's or adapter's capabilities to them.

- **Control descriptors, pack descriptors and runtime target descriptors:** remove `capabilities`. A pack descriptor (typed `TargetPackRef`, `AdapterPackRef`, `DriverPackRef` or `ExtensionPackRef`) is the value a contract or config names a target, adapter, driver or extension by. `ComponentMetadata` no longer has the member, so a descriptor that declares it fails to type-check. What a target declared there now goes in a table of what each database version provides (see "A third-party target" below). What an adapter declared there was a fact about the database or the connection, so it belongs to the target's table or the driver's list.
- **Runtime adapter and runtime driver descriptors** keep the `capabilities` member, and their instances keep `profile.capabilities` and `capabilities`; their types are unchanged. The client reads only the `conn.` keys from them, checking the contract's `conn.` keys against what the adapter and driver declare. A connection capability is the driver's to declare, so an adapter keeps the member and sets it to `[]`, as the built-in SQL adapters do.
- **Contract source providers:** `ContractSourceContext` and `ControlStack` no longer have `capabilities`. A provider that read them takes the list from its own options and writes it to the contract's `requiredCapabilities`.
- **Removed helpers:** `unionCapabilityKeys` (`@prisma/orm-framework/components`) and `CapabilityContributor` (`@prisma/orm-family-sql/contract-ts/contract-builder`) are removed. To merge lists, spread them into a set: `[...new Set([...listA, ...listB])]`.
- **`defineContract` built on the SQL family's builder:** it takes no adapter capabilities. `ContractInput.adapter`, typed `AdapterContractContributions` (exported beside `ContractInput`), holds only `types`, and the contract's capabilities are the `requiredCapabilities` its author passes.

### A third-party target

Do what the built-in MySQL target does. Its files, linked below, are the ones to copy.

- **The table.** Export a table of what each version provides: an object keyed by version, a major version as a number (`15`) or a major and minor version as a string (`'8.4'`), each holding the list of `db.` keys that version provides. Its first row is the oldest supported version, and each row holds every key of the row before it. Check it with `as const satisfies CapabilitiesByVersion`, from `@prisma/orm-family-sql/contract/capability-providers`, so the lists keep their literal keys. MySQL's table is `mysqlCapabilitiesByVersion` in [`server-version.ts`](https://github.com/prisma/orm/blob/main/packages/3-targets/mysql/1-mysql/1-target/src/core/server-version.ts). For a made-up database, Acme DB, whose 2.0 adds a feature to 1.5:

  ```ts
  import type { CapabilitiesByVersion } from '@prisma/orm-family-sql/contract/capability-providers';

  const acme1_5 = ['db.jsonAgg'] as const;

  export const acmeCapabilitiesByVersion = {
    '1.5': acme1_5,
    '2.0': [...acme1_5, 'db.returning'],
  } as const satisfies CapabilitiesByVersion;
  ```

- **The lists.** The facade exports one list per row, named after the database and the version, such as `mysql8_4 = mysqlCapabilitiesByVersion['8.4']`, and the driver's list, `mysqlDriver`, which is the driver's own `mysqlDriverCapabilities` under the facade's name. Both are exported from `/contract-builder` and `/config`.
- **The config and `defineContract`.**
  - The facade's `defineConfig` takes a Prisma schema's path, or `contract: { path, requiredCapabilities }`.
  - It passes `prismaContract` the lists it exports as mixins, `capabilityMixins`: each a `CapabilityMixin` from `@prisma/orm-framework/config`, with a name, its keys and a one-line description.
  - It passes `prismaContract` its rule for a schema that lists no capabilities: `missingRequiredCapabilities: { kind: 'refuse', message }`.
  - A schema then lists its capabilities in a `capabilities` block, such as `capabilities { +acme2_0 +acmeDriver }`. A schema that lists them neither there nor in its entry is refused when the contract is loaded, not when the config is.
  - The facade's `defineContract` refuses a missing or empty list; the SQL family's `defineContract`, which it wraps, does not.

  The built-in facades use these helpers. The first four are published from `@prisma/orm-family-sql/contract/required-capabilities`, the other two from `@prisma/orm-family-sql/family/contract-entry`:
  - `requiredCapabilitiesFor(required, where, fix?)` returns the list, and refuses one that is missing, empty, not a list, or holds a non-string.
  - `requiredCapabilitiesFix(module, lists)` builds the line `defineContract`'s refusal shows, such as `requiredCapabilities: [...mysql8_4, ...mysqlDriver]`, and its import.
  - `requiredCapabilitiesBesideSchemaFor(required, where, lists)` refuses a list in a schema's config entry as `requiredCapabilitiesFor` does, and an empty one with the `capabilities` block to add in its place.
  - `capabilitiesBlockMissing(lists)` is the message of the refusal of a schema that lists no capabilities, showing the block; pass it as `missingRequiredCapabilities.message`.
  - `contractNeitherPathNorEntry(contract, lists)` returns the error to throw for a `contract` that is neither a path nor an entry with a path; its message shows the block.
  - `typescriptContractEntryWithCapabilities(path)` returns the error to throw for a TypeScript contract's config entry that lists capabilities, which belong in `defineContract`.

  MySQL's [`define-config.ts`](https://github.com/prisma/orm/blob/main/packages/3-targets/mysql/1-mysql/9-facade/src/config/define-config.ts) shows them in use.
- **The version.** The control adapter's introspection must set `databaseVersionText` on the `SqlSchemaIR` it returns, the database's version text. MySQL's [`control-adapter.ts`](https://github.com/prisma/orm/blob/main/packages/3-targets/mysql/1-mysql/2-adapter/src/core/migrations/control-adapter.ts) reads it with `SELECT VERSION()`. Without it, signing refuses every database with "Prisma could not read this database's … version".
- **Signing.** The control target implements `databaseCapabilitiesNotProvided`, of type `SqlDatabaseCapabilitiesNotProvidedFn` from `@prisma/orm-family-sql/family/control`: `({ contract, schema }) => DatabaseCapabilitiesNotProvided | undefined`. It returns what the database lacks, or `undefined`; `DatabaseCapabilitiesNotProvided` is exported from `@prisma/orm-framework/components/control`. Without the hook, `db sign` and `db verify` check no `db.` key and no version. Write it in three steps:
  1. Narrow `schema`, which is typed as the general schema node: `schema instanceof SqlSchemaIR`, with `SqlSchemaIR` from `@prisma/orm-family-sql/schema-ir/types`. Its `databaseVersionText` is the version text, `string | undefined`.
  2. When the text is present, parse it with `parseDatabaseVersion(text)` from `@prisma/orm-family-sql/family/control`, which returns `undefined` for text it cannot read.
  3. Return `databaseCapabilitiesNotProvidedByVersion({ database, table, required, databaseVersion, versionQuery })`, also from `@prisma/orm-family-sql/family/control`. `database` is the name messages use, `table` your version table, `required` is `contract.requiredCapabilities`, `databaseVersion` the parsed version or `undefined` (which it reports as a version it could not read), and `versionQuery` the statement messages name.

  MySQL's control target does this through `mysqlDatabaseCapabilitiesNotProvided` in `database-capabilities.ts` (linked below).
- **The runner.** Without a check in the migration runner, `db migrate`, `db update` and `db init` apply migrations to a database that `db sign` refuses, leaving it changed and unsignable. So a target that implements the hook also refuses in its runner:
  1. Read the version with the same statement as introspection, once per run.
  2. Before any space's operations run, call `checkSpacesDatabaseCapabilities(perSpaceOptions, notProvided)` from `@prisma/orm-family-sql/family/control`. `perSpaceOptions` is the list of the runner's execute options, one per space in the run, as the runner receives them; the check reads each one's `destinationContract`. It calls `notProvided(required)` with each space's `requiredCapabilities`, the application's and each extension's, and stops at the first space for which it returns a finding. Write `notProvided` as the same comparison the hook makes, with the version read in step 1.
  3. Return its failure, `MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED`, which names the failing space and says the database was not changed.

  The CLI relies on this: while `db verify` or `db sign` refuses a database, it withholds its usual advice (such as running `db update` to fix a schema difference), because those commands are expected to refuse it too. MySQL's [`database-capabilities.ts`](https://github.com/prisma/orm/blob/main/packages/3-targets/mysql/1-mysql/1-target/src/core/migrations/database-capabilities.ts) (`ensureMysqlDatabaseProvidesCapabilities`) and [`runner.ts`](https://github.com/prisma/orm/blob/main/packages/3-targets/mysql/1-mysql/1-target/src/core/migrations/runner.ts) show both.
- **Your users.** Their contracts now need a list. Write upgrade notes for them, as these instructions do for MySQL, MariaDB and SQLite: the `capabilities` block to add to a Prisma schema, the lists a TypeScript contract imports, and that each existing database must be signed again. Tell a user who adds the block to delete the `requiredCapabilities` line from the config's contract entry: a list in both places fails contract loading with `CONTRACT.ARGUMENT_INVALID`.

### A third-party driver

Export what the driver's connection provides, such as `mysqlDriverCapabilities`, and declare the same list on the runtime driver descriptor and on the driver instance. A target's facade exports it under its own name, as MySQL's exports `mysqlDriver`.

## `other-sql-adapter-capability-exports-removed`

`mysqlAdapterCapabilities`, `mariadbAdapterCapabilities` and `sqliteAdapterCapabilities` are removed. Spread the version list and the driver list instead.

## `other-sql-capability-keys-removed`

`db.limit`, `db.orderBy`, `db.foreignKeys` and `db.enums` are no longer capability keys on these databases. Remove code that reads or writes them.
