---
type: Reference
title: "Capabilities Reference"
description: "Which capabilities are there, which version of each database provides them, how does a contract list them, and where is each one checked? Has the tables for PostgreSQL, MySQL, MariaDB and SQLite, what an empty list means, how to rewrite the contract of a release candidate, and which capabilities decide how the ORM client loads related records."
x-belongs-to: "/design/subjects/data-contract.md"
---

# Capabilities Reference

> **This page isn't binding.** It belongs to [Data contract](../design/subjects/data-contract.md), where you find what has been decided. <!-- recall -->

A capability is a fact that a database version or a connection provides, and that a contract requires, such as `RETURNING` or interactive transactions. On PostgreSQL, MySQL, MariaDB and SQLite the author lists the capabilities the contract requires as keys, such as `db.returning`; a MongoDB contract lists none. `contract.json` stores them in `requiredCapabilities`, as the list of keys, sorted and without duplicates:

```json
{
  "requiredCapabilities": ["conn.interactiveTransactions", "db.distinctOn", "db.returning"]
}
```

The query builder and the ORM client offer a feature only when the contract lists its key. The list is fixed when the contract is emitted. Nothing adds to it at run time, and the client does not ask the database.

The decision record is [ADR 335](../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md).

## Who declares a capability

On every SQL database, each capability is declared by the component that knows the fact:

| Component | Declares | Example |
| --- | --- | --- |
| Target | What the database provides, by version | `db.lateral` on PostgreSQL 15 to 18 |
| Driver | What the connection provides | `conn.interactiveTransactions` |

No adapter and no extension declares a capability. Nothing a component declares is added to a contract: the contract holds the list its author writes. MongoDB is covered in [its own section](#mongodb).

Every key Prisma publishes starts with one of two prefixes, which say who must provide it:

- `db.`: the database. Signing checks these keys.
- `conn.`: the connection. The client checks these keys.

Signing reads only `db.` keys and the client reads only `conn.` keys. A key with any other prefix is stored, but nothing checks it.

## PostgreSQL

### The table of versions

The PostgreSQL target holds the table of which version provides which capability: `postgresCapabilitiesByVersion` in `@prisma/orm-target-postgres/target/server-version`. Prisma supports PostgreSQL 15, 16, 17 and 18. No feature Prisma supports needs a version above 15, so the four versions' lists are equal today:

| Capability | 15 | 16 | 17 | 18 | What reads it |
| --- | --- | --- | --- | --- | --- |
| `db.distinctOn` | yes | yes | yes | yes | `distinctOn()` |
| `db.forNoKeyUpdate` | yes | yes | yes | yes | `forNoKeyUpdate()` |
| `db.forKeyShare` | yes | yes | yes | yes | `forKeyShare()` |
| `db.returning` | yes | yes | yes | yes | Reading back rows an insert, update or delete wrote |
| `db.defaultInInsert` | yes | yes | yes | yes | `DEFAULT` as a value in a multi-row insert; without it the ORM client groups the rows by the columns each one sets and writes one insert per group |
| `db.lateral` | yes | yes | yes | yes | Lateral joins |
| `db.fullJoin` | yes | yes | yes | yes | `FULL JOIN` (`outerFullJoin()` in the SQL builder) |
| `db.rightJoin` | yes | yes | yes | yes | `RIGHT JOIN` (`outerRightJoin()` in the SQL builder) |
| `db.scalarList` | yes | yes | yes | yes | A scalar list field in a Prisma schema; a list parameter of a prepared statement (a parameter declared with `many: { elementNullable }` in `prepare`) |
| `db.checkConstraint` | yes | yes | yes | yes | `@@check` in a Prisma schema |
| `db.indexNullsOrder` | yes | yes | yes | yes | A nulls placement on an index column: `nulls: First` or `nulls: Last` in `sort(...)` in a Prisma schema's `@@index`, and `nulls` in `sort(...)` in a TypeScript contract's `constraints.index` |
| `db.insertOnConflictSkip` | yes | yes | yes | yes | `createAll(rows, { onConflict: 'skip' })` and the same option of `createAndCount` |
| `db.insertOnConflictWithoutTarget` | yes | yes | yes | yes | The same option without `conflictOn` |
| `db.insertOnConflictTarget` | yes | yes | yes | yes | An upsert whose conflict clause names its columns |
| `db.forUpdate` | yes | yes | yes | yes | `forUpdate()` |
| `db.forShare` | yes | yes | yes | yes | `forShare()` |
| `db.lockOf` | yes | yes | yes | yes | The `of` option of the locking methods, and the ORM's locking methods |
| `db.lockNowait` | yes | yes | yes | yes | The `nowait` option of the locking methods |
| `db.lockSkipLocked` | yes | yes | yes | yes | The `skipLocked` option of the locking methods |
| `db.jsonAgg` | yes | yes | yes | yes | The [one-query include](#capabilities-that-choose-how-includes-load) |
| `db.outerReferencesInDerivedTables` | yes | yes | yes | yes | The one-query include |
| `db.jsonAggWithoutTruncation` | yes | yes | yes | yes | The one-query include |

A supported version's list does not change within a major version of Prisma, and a test pins each list (see [Maturity and versioning of keys](#maturity-and-versioning-of-keys)).

The PostgreSQL driver declares `conn.interactiveTransactions`.

A PostgreSQL contract that requires a `db.` key that appears in no version's list, such as a typo or a capability a newer release of Prisma added, cannot be signed: no known PostgreSQL version provides it, so `db verify`, `db sign` and the migration commands refuse it as unrecognized.

### How a contract gets its list

The author writes the list of every capability the contract requires, where the contract is written. `@prisma/orm-postgres/contract-builder` and `@prisma/orm-postgres/config` export these lists of keys to build it from:

- `postgres15` to `postgres18`: what each supported PostgreSQL version provides, one column of the table above each.
- `postgresDriver`: what the driver's connection provides.

The keys are the same strings error messages print. The same names are mixins a Prisma schema's `capabilities` block includes.

The list is written in one of these places:

- A TypeScript contract lists them in `defineContract`: `defineContract({ requiredCapabilities: [...postgres18, ...postgresDriver] }, …)`.
- A Prisma schema lists them in its `capabilities` block, shown below.
- A Prisma schema may instead list them in the config's contract entry, until Prisma 9.0: `contract: { path: './prisma/contract.prisma', requiredCapabilities: [...postgres18, ...postgresDriver] }`. A `.ts` path with `requiredCapabilities` beside it is refused.
- A Prisma 7 schema lists them in `prisma7Schema('prisma/schema.prisma', { requiredCapabilities: [...postgres18, ...postgresDriver] })`.
- A config that builds its contract source itself, with `prismaContract` or `prisma7Contract`, passes `requiredCapabilities: [...postgres18, ...postgresDriver]` to the source, or, for `prismaContract`, writes a `capabilities` block in the schema.

The `capabilities` block is written once, at the top level of one of the contract's schema files:

```prisma
// use prisma-8

capabilities {
  +postgres18
  +postgresDriver
}
```

- Each member is a key, such as `db.returning`, alone on its line, or an inclusion of a mixin, such as `+postgres18`. A key is two names joined by one dot.
- `+postgres18` places the keys of the list `postgres18`, so the schema emits the same `contract.json`, and the same profile hash, as `requiredCapabilities: [...postgres18, ...postgresDriver]`.
- A key the block gets twice is an error: written twice, written and included, or included twice. So `+postgres17` with `+postgres18` is an error, since both have the same keys; the message names the list that provided them first and says to include only one of the lists.
- To leave a key out, write the keys of the list yourself, or declare a `capabilities mixin` of your own with them and include it ([ADR 269](../architecture%20docs/adrs/ADR%20269%20-%20PSL%20mixins.md)).
- A block with no keys, a second block, a block inside a `namespace`, and a block with a name are refused. The refusal of an empty block says what to write: a key such as `db.returning`, or `+<name>` with the names of the lists this database supplies. An inclusion of a name that is not one of them, such as `+postgres71`, is refused with the names that are.
- A block with an error that leaves its list partial (an inclusion that cannot be found, a key that is not two names joined by one dot, or no keys at all) does not give the contract a list. The rest of the schema is still read and its errors reported, but the checks that need the list, such as whether `@@check` may be used, are skipped, and the block is reported with `PSL_CAPABILITIES_UNKNOWN` until it is fixed.
- `prisma contract print` writes the contract's list as a `capabilities` block, every key written out, after the `// use prisma-8` line. A project that keeps its list in the config deletes it there when it switches to the printed file; the command's next step says so.
- The PostgreSQL `defineConfig` supplies the mixins to the source it builds. A source the config builds itself gets them only by passing them: `prismaContract(path, { capabilityMixins, … })`, with `capabilityMixins` from `@prisma/orm-postgres/config`. Without them, `+postgres18` is a mixin that cannot be found, and `PSL_CAPABILITIES_UNKNOWN`, reported at the block, says to pass `capabilityMixins`. A block that writes its keys still works.

A schema that has a block and whose config entry also has a list is refused with `CONTRACT.ARGUMENT_INVALID`, even when the two lists are equal; delete the `requiredCapabilities` line beside the contract path to keep the block. The rest of the schema is still read with the block's keys, so its other errors show too.

In `defineContract`, the config's contract entry and `prisma7Schema`, the list must be a list, not empty, and each entry a string; otherwise `CONTRACT.ARGUMENT_INVALID` says which condition failed. So in these places, and in a `capabilities` block, a contract must require at least one capability. A source the config builds itself, with `prismaContract` or `prisma7Contract`, may be given an explicit empty list, `requiredCapabilities: []`, which emits a contract that requires nothing. So do the SQL family's own contract builders, `buildBoundContract` and `buildSqlContractFromDefinition` from `@prisma/orm-family-sql/contract-ts/contract-builder`, when they are given no list; a database package's `defineContract` checks the list before it calls one. A later release may warn about either.

On a SQL database, a contract that leaves the list out is refused with `CONTRACT.ARGUMENT_INVALID`, which shows what to write. `defineContract` and `prisma7Schema` without it are a type error, and are refused when they run, with the line to write and its import. A Prisma schema with no `capabilities` block, given as a bare `.prisma` path or as a config entry with no list, is refused when its contract is loaded, with the block to add. A source the config builds itself is refused too: `prismaContract` given no `requiredCapabilities`, for a schema with no block, when the contract is loaded, and `prisma7Contract` given none when it is called, where it is also a type error.

To leave a capability out, filter it out or write the keys yourself:

```typescript
requiredCapabilities: [
  ...postgres18.filter((capability) => capability !== 'db.insertOnConflictTarget'),
  ...postgresDriver,
]
```

The refusal of a source built with `prismaContract` says where the list can be written:

```text
State the capabilities your contract requires in a capabilities block in your schema, or in requiredCapabilities in the options of prismaContract('./prisma/contract.prisma'). The schema has no block, and the options have no list. The database package's `/config`, such as `@prisma/orm-postgres/config`, exports the lists to use. To include them in a block as `+<name>`, pass its `capabilityMixins` to prismaContract.
```

A contract that lists no capabilities has these effects:

- `transaction()` is a type error and throws `ORM.CAPABILITY_MISSING`.
- Row locks, `distinctOn` and skip-on-conflict writes are refused with the same code.
- Includes still work, with one query per relation.
- A prepared read with includes is refused: a prepared read is one statement, so it needs the one-query include and its three keys, and cannot fall back to one query per relation.
- A schema with a scalar list (`String[]`) or `@@check` does not emit at all.

The remedy is to add the list to the source, such as `[...postgres18, ...postgresDriver]`, and emit again: a `capabilities` block in a Prisma schema, or the lists imported from `@prisma/orm-postgres/config`.

A list without `conn.interactiveTransactions`, which `postgresDriver` includes, makes `transaction()` unavailable. Nothing warns when the contract is emitted or the client is created: calling `transaction()` is a type error when the contract's type is known, and is otherwise refused with `ORM.CAPABILITY_MISSING`, which says to add the key. `prisma orm init` writes the driver's list into every new project.

The type-level checks (see [Where each check happens](#where-each-check-happens)) see a key only if the contract's type names it. Spreads of these lists, a `filter` of them and keys written out keep the names. A list typed `readonly string[]`, which is what `RequiredCapabilities` is, names none.

### Contracts emitted by a release candidate

A release candidate, `8.0.0-rc.25` or earlier, stored the list as `capabilities`, with `sql.` and `postgres.` keys. A development build before 8.0 stored `requiredCapabilities` grouped by provider (`{ "db": { "returning": true } }`).

- **What is refused.** Every reader refuses such a `contract.json` with `CONTRACT.VALIDATION_FAILED` and the message "This contract was written by an earlier release of Prisma, in a format this release no longer reads." A migration snapshot such a release wrote is refused with `MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH`, because its storage hash was computed by the old hash rules. The refusal is triggered by the field name, not by the file's format version, so a file the script below has rewritten is read normally.
- **What the `contract-hash-inputs` script changes.** It renames the field to `requiredCapabilities`, turns `sql.interactiveTransactions` into `conn.interactiveTransactions` and every other kept key into `db.`, and writes the keys as a sorted list. It drops the keys nothing reads: in a PostgreSQL contract the nine the release candidates wrote, such as `postgres.jsonAgg` and `sql.enums`, and in any contract every key in another namespace, such as one an extension declared. It computes the profile hash again, and rewrites the migration snapshots too.
- **How to run it.** The script and its guide ship in each database package, such as `@prisma/orm-postgres`, as part of the `prisma-8` agent skill. With a coding agent, ask it to upgrade Prisma from the version you were on; the skill finds the steps. By hand, install the new release, then follow the `instructions.md` files in `node_modules/@prisma/orm-<database>/skills/prisma-8/upgrading/app/upgrades/` in order; one of them has a `contract-hash-inputs` section ([error reference](./error-reference.md#contractvalidation_failed)).

### Where each check happens

| When | What is checked | On failure |
| --- | --- | --- |
| Authoring a Prisma schema | A feature that needs a key, such as `@@check`, a scalar list, or `nulls:` in an `@@index` `sort(...)` | A diagnostic at the feature, such as `PSL_CHECK_UNSUPPORTED_TARGET`, `PSL_SCALAR_LIST_UNSUPPORTED_TARGET` or `PSL_INDEX_NULLS_ORDER_UNSUPPORTED_TARGET` |
| Building a TypeScript contract | `nulls` in a `constraints.index` `sort(...)` | `CONTRACT.INDEX_INVALID`, naming the field and `db.indexNullsOrder`, and saying to remove `nulls` or, where the database provides it, to add the key |
| Type-checking a query | A method that needs a key, such as `forUpdate()`, `distinctOn()` or `outerFullJoin()` | The method is not offered |
| Running a query | The same methods, for a contract whose type does not name its keys, such as a list typed as `readonly string[]` | `ORM.CAPABILITY_MISSING`. A locking clause that reaches a renderer that cannot write it fails with `RUNTIME.AST_UNSUPPORTED`: MySQL's and MariaDB's renderers refuse every row lock, even for a contract that lists a lock key |
| Type-checking `transaction()` | `conn.interactiveTransactions` | The callback passed to `transaction()` is a type error that names the key |
| Calling `transaction()` | `conn.interactiveTransactions` | `ORM.CAPABILITY_MISSING` |
| Calling `prepare` with a list parameter (`many`) | `db.scalarList` | `ORM.CAPABILITY_MISSING`, before the callback runs |
| Creating the client | The `conn.` keys must be provided by the client's driver | A type error, and a warning with code `CONTRACT.CAPABILITIES_NOT_PROVIDED` through the client's `log` when its runtime is created (by the first query, `db.runtime()` or `db.connect()`), before the database is used, once per client: `postgresServerless` gives it from its first `connect()` only. `verifyContractSignature: false` turns the warning off |
| `db verify`, `db sign` | The `db.` keys against the server's version (`server_version_num`) | `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED`; nothing is signed |
| `db migrate`, `db update`, `db init` | The contract's `db.` keys against the server's version, first for the Prisma contract space, then for every other contract space, before any of them runs | `MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED`. Refused at the first check, nothing is changed; refused at the second, only the Prisma contract space may have been updated, and the error says so |

Every `db.` key the contract requires is checked against the database:

- A server older than PostgreSQL 15 is always refused.
- A server newer than the newest supported version is checked against the newest version's list.
- The refusal names the first version that provides each missing capability, and separately the keys that appear in no version's list.

```text
Your contract requires database capabilities first available in PostgreSQL 19 (db.mergeReturning), but this database runs PostgreSQL 18.1. Either upgrade the database, or remove them from your contract's required capabilities.
Your contract requires unrecognized database capabilities (db.someNewThing). They are not provided by any known PostgreSQL version. Remove them from your contract's required capabilities.
```

No version's list today has `db.mergeReturning` or `db.someNewThing`. The first line supposes a later release of Prisma that adds a list for PostgreSQL 19 with the new key `db.mergeReturning`, signing a database that runs PostgreSQL 18. The second is how this release reports any key that appears in no version's list.

The refusal does not suggest `db update`, since that cannot upgrade a server. [Error reference](./error-reference.md) has each code.

## MySQL, MariaDB and SQLite

These databases follow the same rules as PostgreSQL. Each target holds a table of which version provides which capability, each version named by its major and minor version. MySQL's and MariaDB's have one row, the oldest supported version. SQLite's has two: 3.38, the oldest supported version, and 3.39, which added `FULL JOIN` and `RIGHT JOIN`. A blank means Prisma does not use that feature on that target, for the reason given below where there is one; it is not a claim that the database lacks the feature.

| Capability | MySQL `'8.4'` | MariaDB `'10.11'` | SQLite `'3.38'` | SQLite `'3.39'` |
| --- | --- | --- | --- | --- |
| `db.defaultInInsert` | yes | yes | | |
| `db.jsonAgg` | yes | yes | yes | yes |
| `db.outerReferencesInDerivedTables` | yes | | yes | yes |
| `db.jsonAggWithoutTruncation` | yes | | yes | yes |
| `db.returning` | | | yes | yes |
| `db.insertOnConflictSkip` | | | yes | yes |
| `db.insertOnConflictWithoutTarget` | | | yes | yes |
| `db.insertOnConflictTarget` | | | yes | yes |
| `db.rightJoin` | yes | yes | | yes |
| `db.fullJoin` | | | | yes |
| `db.indexNullsOrder` | | | | |

`db.rightJoin` is `RIGHT JOIN` and `db.fullJoin` is `FULL JOIN`; the SQL builder offers `outerRightJoin()` and `outerFullJoin()` only to a contract that requires them. MySQL and MariaDB have no `FULL JOIN`. SQLite added both joins in 3.39, so a contract that uses them on SQLite spreads `sqlite3_39`, and signing refuses a SQLite library older than 3.39. Every Node.js version Prisma supports bundles a newer SQLite.

No MySQL, MariaDB or SQLite list has `db.indexNullsOrder`: these databases keep a direction on an index column but no nulls placement, so a contract built from their lists that places nulls on an index column is refused when it is built; a contract that lists the key anyway is refused when the database is signed or migrated. A direction alone, such as `sort(createdAt, Desc)`, needs no key.

MySQL and MariaDB have none of the three `db.insertOnConflict…` keys. `ON DUPLICATE KEY UPDATE` fires on any unique key, so it cannot be limited to named conflict columns (`db.insertOnConflictTarget`). Skipping a conflicting row would need `INSERT IGNORE`, which also turns foreign-key and `NOT NULL` errors into warnings, so the adapter refuses it (`db.insertOnConflictSkip` and `db.insertOnConflictWithoutTarget`).

Each package exports two kinds of list from `/contract-builder` and `/config`: one for each row of its table of versions, and its driver's list. Each driver, MySQL's and SQLite's, declares `conn.interactiveTransactions`; MariaDB's driver is MySQL's, so `mariadbDriver` is the same list as `mysqlDriver`.

| Package | Version's list | Driver list | Table of versions |
| --- | --- | --- | --- |
| `@prisma/orm-mysql` | `mysql8_4` | `mysqlDriver` | `mysqlCapabilitiesByVersion` in `@prisma/orm-target-mysql/target/server-version` |
| `@prisma/orm-mariadb` | `mariadb10_11` | `mariadbDriver` | `mariadbCapabilitiesByVersion` in `@prisma/orm-target-mariadb/target/server-version` |
| `@prisma/orm-sqlite` | `sqlite3_38`, `sqlite3_39` | `sqliteDriver` | `sqliteCapabilitiesByVersion` in `@prisma/orm-target-sqlite/target/server-version` |

Where the list is written, and what happens when it is missing:

- A TypeScript contract lists it in `defineContract`: `defineContract({ requiredCapabilities: [...mysql8_4, ...mysqlDriver] }, …)`. A missing list is a type error, and a missing or empty one is refused at run time with `CONTRACT.ARGUMENT_INVALID` and the line to write with its import.
- A Prisma schema lists it in its `capabilities` block, as on PostgreSQL, with this package's mixins: `+mysql8_4` and `+mysqlDriver`, `+mariadb10_11` and `+mariadbDriver`, or `+sqlite3_39` (`+sqlite3_38` for a SQLite library older than 3.39) and `+sqliteDriver`.
- A Prisma schema may instead list it in the config's contract entry, until Prisma 9.0: `contract: { path: './prisma/contract.prisma', requiredCapabilities: [...mysql8_4, ...mysqlDriver] }`. An empty list there is refused when the config loads, and a `.ts` path with `requiredCapabilities` beside it is refused. Listing it in both places is refused, as on PostgreSQL.
- A Prisma schema's entry may leave the list out, and the path may be given bare. The config then loads, and loading the contract source refuses a schema with no `capabilities` block, with `CONTRACT.ARGUMENT_INVALID` and the block to add (shown below). `prisma contract emit` and the editor report it at the start of the first schema file, in sorted path order.
- A config that builds its contract source itself with `prismaContract` passes `requiredCapabilities` to it, or writes a `capabilities` block in the schema; it passes `capabilityMixins` from the package's `/config` for the block to include the mixins. A source given neither is refused when the contract is loaded, and an explicit `requiredCapabilities: []` is accepted, as on PostgreSQL.

`prisma7Schema` is PostgreSQL's only; these targets have no Prisma 7 schema source.

The refusal of a Prisma schema that lists its capabilities nowhere, on MySQL:

```text
State the capabilities your contract requires in a capabilities block in your schema. The schema has none, and the config lists none. Add this to your schema:

capabilities {
  +mysql8_4
  +mysqlDriver
}
```

The checks are PostgreSQL's (see [Where each check happens](#where-each-check-happens)), except how the version is read. Signing and the migration commands read the version with `SELECT VERSION()` on MySQL and MariaDB and `SELECT sqlite_version()` on SQLite, and compare the leading version numbers: MySQL `8.4.3-log` reads as 8.4.3, which uses the list for `'8.4'`. A database older than MySQL 8.4, MariaDB 10.11 or SQLite 3.38 is refused:

```text
This release of Prisma requires MySQL 8.4 or later. This database runs MySQL 8.0.36. Upgrade the database to MySQL 8.4 or later.
```

A MySQL-compatible server is judged by the version it reports. These setups are refused, each with its remedy; [ADR 335](../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md#signing-checks-the-database) links each vendor's documentation:

- MySQL 8.0 to 8.3, and MariaDB before 10.11: upgrade the database.
- Aurora MySQL 3, which reports a MySQL 8.0 version: move to Aurora MySQL 8.4.
- TiDB, which reports `8.0.11-TiDB-…` by default: set its `server-version` setting to 8.4 or later.
- Vitess before 23, which reports an older version by default: set `mysql_server_version`, or move to Vitess 23, whose default is 8.4.
- A server behind ProxySQL, when ProxySQL answers `SELECT VERSION()` itself instead of forwarding it to the server. It does so when `mysql-select_version_forwarding` is 0, or is 2 and it cannot forward. Set the variable to 1 or to its default, 3, so that the server's own version is reported.

SQLite's version is that of the SQLite library in the process that runs the command, for Node usually the SQLite it bundles.

## MongoDB

A MongoDB contract lists no capabilities, because MongoDB's components declare none. The server's version is still checked: signing, verifying and the migration commands refuse a server older than MongoDB 7.0.3, or one whose version they can't read, with the codes in [Where each check happens](#where-each-check-happens).

## Capabilities that choose how includes load

| The contract requires | How the ORM client loads includes |
| --- | --- |
| All three of `db.jsonAgg`, `db.outerReferencesInDerivedTables` and `db.jsonAggWithoutTruncation` | With one query: a correlated subquery per include aggregates the related rows into JSON |
| Not all three | With one query per relation: it reads the parent rows, then the related rows of all those parents in one statement per include, and joins them in memory |

- The PostgreSQL, MySQL and SQLite version lists have all three keys. MariaDB's has only `db.jsonAgg` of the three, so MariaDB always loads includes with one query per relation.
- With one query per relation, a very large set of parents is split: each statement carries at most 10 000 bound parameters and about 1 MiB of key values.
- Every parent table in the include tree needs a primary key or a unique key with no nullable column; without one the read fails with `ORM.ROW_IDENTITY_MISSING`.
- There is no user switch between the two ([ADR 164](../architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md)).

## Extensions

The extension descriptor has no field for capabilities. An extension's operations and types go through the operation registry and the codecs ([ADR 335](../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)).

## Maturity and versioning of keys

- A capability has no maturity level of its own. It has the level of the package that publishes it ([ADR 330](../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md)).
- There are no feature flags. A feature that is not ready ships in a package below Generally Available, or as a function whose name starts with its level, such as `preview_`. A capability key never carries a level.
- A capability key is immutable once published: changing what a published key means requires a new key. The release candidates' keys are the one exception (see [Contracts emitted by a release candidate](#contracts-emitted-by-a-release-candidate)).
- A list Prisma publishes, whether a database version's or a driver's, does not change within a major version of Prisma. A change would alter what every contract built from that list requires, and with it each contract's profile hash.
- So a capability arrives in a minor release of Prisma only with the list for a newly supported database version. A contract that requires a `db.` key added in a later minor release cannot be signed by an earlier release, which refuses the key as unrecognized, like any key that appears in no row ([ADR 335](../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)).

## References

- [ADR 335: A contract lists the capabilities it requires](../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)
