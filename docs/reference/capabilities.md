# Capabilities Reference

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

No adapter declares a capability, and extension packs declare none. Nothing a component declares is added to a contract: the contract holds the list its author writes. MongoDB's components declare none (see [MongoDB](#mongodb)).

A key's prefix says who must provide it: `db.` the database, `conn.` the connection. Signing checks the `db.` keys and the client checks the `conn.` keys. Every SQL target uses the same two prefixes. They only select what each check compares: any string is a capability key, and a key with another prefix is stored like any other and no check selects it.

## PostgreSQL

### The table of versions

The PostgreSQL target holds the table of which version provides which capability: `postgresCapabilitiesByVersion` in `@prisma/orm-target-postgres/target/server-version`. Prisma supports PostgreSQL 15, 16, 17 and 18. No feature Prisma supports needs a version above 15, so the four rows are equal today:

| Capability | 15 | 16 | 17 | 18 | What reads it |
| --- | --- | --- | --- | --- | --- |
| `db.distinctOn` | yes | yes | yes | yes | `distinctOn()` |
| `db.forNoKeyUpdate` | yes | yes | yes | yes | `forNoKeyUpdate()` |
| `db.forKeyShare` | yes | yes | yes | yes | `forKeyShare()` |
| `db.returning` | yes | yes | yes | yes | Reading back rows an insert, update or delete wrote |
| `db.defaultInInsert` | yes | yes | yes | yes | `DEFAULT` as a value in a multi-row insert; without it the ORM splits the insert by columns |
| `db.lateral` | yes | yes | yes | yes | Lateral joins |
| `db.scalarList` | yes | yes | yes | yes | A scalar list field in a Prisma schema; a list parameter of a prepared statement (`many: { elementNullable }` in `prepare`) |
| `db.checkConstraint` | yes | yes | yes | yes | `@@check` in a Prisma schema |
| `db.insertOnConflictSkip` | yes | yes | yes | yes | `createAll(rows, { onConflict: 'skip' })` and the same option of `createAndCount` |
| `db.insertOnConflictWithoutTarget` | yes | yes | yes | yes | The same option without `conflictOn` |
| `db.insertOnConflictTarget` | yes | yes | yes | yes | An upsert whose conflict clause names its columns |
| `db.forUpdate` | yes | yes | yes | yes | `forUpdate()` |
| `db.forShare` | yes | yes | yes | yes | `forShare()` |
| `db.lockOf` | yes | yes | yes | yes | The `of` option of the locking methods, and the ORM's locking methods |
| `db.lockNowait` | yes | yes | yes | yes | The `nowait` option of the locking methods |
| `db.lockSkipLocked` | yes | yes | yes | yes | The `skipLocked` option of the locking methods |
| `db.jsonAgg` | yes | yes | yes | yes | The one-query include (see below) |
| `db.outerReferencesInDerivedTables` | yes | yes | yes | yes | The one-query include |
| `db.jsonAggWithoutTruncation` | yes | yes | yes | yes | The one-query include |

A supported version's row does not change within a major version, and a test pins each row. A feature that needs a newer database arrives with a new row.

The PostgreSQL adapter declares no capabilities. The PostgreSQL driver declares `conn.interactiveTransactions`.

A PostgreSQL contract that requires a `db.` key no row of the table names, such as a typo or a capability a newer release of Prisma added, cannot be signed: no known PostgreSQL version provides it, so `db verify`, `db sign` and the migration commands refuse it as unrecognized.

### How a contract gets its list

The author writes the list of every capability the contract requires, where the contract is written. Nothing is added to it. The facade exports what each supported version provides, `postgres15` to `postgres18`, built from the table above, and what the driver's connection provides, `postgresDriver`, from `@prisma/orm-postgres/contract-builder` and `@prisma/orm-postgres/config`. Each is a list of capability keys as messages print them.

- A TypeScript contract lists them in `defineContract`: `defineContract({ requiredCapabilities: [...postgres18, ...postgresDriver] }, …)`.
- A Prisma schema lists them in the config's contract entry: `contract: { path: './prisma/contract.prisma', requiredCapabilities: [...postgres18, ...postgresDriver] }`. A `.ts` path with `requiredCapabilities` beside it is refused.
- A Prisma 7 schema lists them in `prisma7Schema('prisma/schema.prisma', { requiredCapabilities: [...postgres18, ...postgresDriver] })`.
- A config that builds its contract source itself, with `prismaContract` or `prisma7Contract`, passes `requiredCapabilities: [...postgres18, ...postgresDriver]` to the source.

The list must be a list, not empty, and each entry a string; otherwise `CONTRACT.ARGUMENT_INVALID` says which of the three it is.

Until Prisma 8.0, the list may be left out, as a contract written for a release candidate leaves it out: in `defineContract`, in the config's contract entry (or a bare `.prisma` path), in `prisma7Schema`, and in a contract source the config builds itself and passes to the PostgreSQL `defineConfig`, such as `prismaContract(...)` without `requiredCapabilities` or `typescriptContract(contract)`. Such a contract requires the newest version's list and the driver's, `[...postgres18, ...postgresDriver]`, the list `prisma orm init` writes, and its type knows those keys. The commands that load the contract source, `prisma contract emit` and `prisma contract print` among them, report the warning `CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED` with what to write and its import, and emit's exit code does not change. A Prisma schema source given no `requiredCapabilities` is read with the default, so a scalar list (`String[]`) or `@@check` works. Building a TypeScript contract anywhere else prints nothing. Prisma 8.0 removes the default and requires the list.

To leave a capability out, filter it out or write the keys yourself:

```typescript
requiredCapabilities: [
  ...postgres18.filter((capability) => capability !== 'db.insertOnConflictTarget'),
  ...postgresDriver,
]
```

A config built with the core `defineConfig`, which names the target, adapter and driver itself, gets no default and no warning: only the PostgreSQL `defineConfig` knows it. After the next `prisma contract emit`, a source given no `requiredCapabilities` writes a contract that lists no capabilities. The client then refuses the features that need a capability: `transaction()` is a type error and throws `ORM.CAPABILITY_MISSING`, and row locks, `distinctOn`, skip-on-conflict writes and prepared reads with includes are refused with the same code. Includes still work, with one query per relation. A schema with a scalar list (`String[]`) or `@@check` does not emit at all. Add `requiredCapabilities: [...postgres18, ...postgresDriver]` to its source, imported from `@prisma/orm-postgres/config`, before emitting.

A list without `postgresDriver` does not require `conn.interactiveTransactions`, so `transaction()` is unavailable to it. Spreads of these lists, a filter by comparison and keys written out all stay literal in the contract's type, so the type-level checks below see each key. A list typed as `RequiredCapabilities` names no key in the type.

Extensions listed in `extensions` add no keys, and an extension cannot declare one. `contract.json` stores the keys as a sorted list, and never a version.

### Contracts emitted by a release candidate

A release candidate stored the list as `capabilities`, with `sql.` and `postgres.` keys, some of which nothing reads any more, such as `postgres.jsonAgg`. Every reader refuses such a `contract.json` with `CONTRACT.VALIDATION_FAILED`, with the message "This contract was written by an earlier release of Prisma, in a format this release no longer reads. Prisma includes a tool that brings your stored contracts up to date. How to run it: https://docs.prisma.io/docs/orm/v8/reference/error-reference#CONTRACT.VALIDATION_FAILED" The one-time `contract-hash-inputs` upgrade script rewrites such a file. A migration snapshot the release candidate wrote is refused before that check, because its storage hash was computed by the old hash rules; the same script rewrites it. The script renames the field, turns `sql.interactiveTransactions` into `conn.interactiveTransactions` and every other key into `db.`, drops the keys nothing reads, writes the sorted list and computes the profile hash again. A development build before 8.0 stored `requiredCapabilities` grouped by provider (`{ "db": { "returning": true } }`); it is refused the same way, and the same script writes it as the list. The check looks at the field, not at the file's format version, so a file the script rewrote reads.

### Where each check happens

| When | What is checked | On failure |
| --- | --- | --- |
| Authoring a Prisma schema | A feature that needs a key, such as `@@check` or a scalar list | A diagnostic, such as `PSL_CHECK_UNSUPPORTED_TARGET` or `PSL_SCALAR_LIST_UNSUPPORTED_TARGET` |
| Type-checking a query | A method that needs a key, such as `forUpdate()` or `distinctOn()` | The method is not offered |
| Running a query | The same methods, for a contract whose type does not say | `ORM.CAPABILITY_MISSING`; a locking clause the adapter cannot render fails with `RUNTIME.AST_UNSUPPORTED` |
| Type-checking `transaction()` | `conn.interactiveTransactions` | The callback passed to `transaction()` is a type error that names the key |
| Calling `transaction()` | `conn.interactiveTransactions` | `ORM.CAPABILITY_MISSING` |
| Calling `prepare` with a list parameter (`many`) | `db.scalarList` | `ORM.CAPABILITY_MISSING`, before the callback runs |
| Creating the client | The `conn.` keys must be provided by the client's adapter and driver | A type error, and a warning with code `CONTRACT.CAPABILITIES_NOT_PROVIDED` through the client's `log`, once per runtime: once for most clients, and once per `connect()` for `postgresServerless`. `verifyContractSignature: false` turns the warning off |
| `db verify`, `db sign` | The `db.` keys against the server's version (`server_version_num`) | `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED`; nothing is signed |
| `db migrate`, `db update`, `db init` | First the server's version, before the command updates the Prisma contract space; then the same keys for every other contract space, before any of them runs | `MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED`. Refused at the first check, nothing is changed; refused at the second, only the Prisma contract space may have been updated, and the error says so |

Every `db.` key the contract requires is checked against the database. A server older than PostgreSQL 15 is always refused. A server newer than the last row is treated as the last row. The refusal is a list: it names the first version that provides each missing capability, and separately the capabilities no known version provides:

```text
Your contract requires database capabilities first available in PostgreSQL 17 (db.mergeReturning), but this database runs PostgreSQL 15.4. Either upgrade the database, or remove them from your contract's required capabilities.
Your contract requires unrecognized database capabilities (db.someNewThing). They are not provided by any known PostgreSQL version. Remove them from your contract's required capabilities.
```
 The CLI offers no `db update` for it, since that cannot upgrade a server. [Error reference](./error-reference.md) has each code.

## MySQL, MariaDB and SQLite

These databases follow the same rules as PostgreSQL. Each target holds a table of which version provides which capability, with one row today, the oldest supported version: `mysqlCapabilitiesByVersion` in `@prisma/orm-target-mysql/target/server-version`, `mariadbCapabilitiesByVersion` in `@prisma/orm-target-mariadb/target/server-version` and `sqliteCapabilitiesByVersion` in `@prisma/orm-target-sqlite/target/server-version`. The table's keys are a major and minor version. A blank means Prisma does not use that feature on that target, for the reason given below where there is one; it is not a claim that the database lacks the feature.

| Capability | MySQL `'8.4'` | MariaDB `'10.11'` | SQLite `'3.38'` |
| --- | --- | --- | --- |
| `db.defaultInInsert` | yes | yes | |
| `db.jsonAgg` | yes | yes | yes |
| `db.outerReferencesInDerivedTables` | yes | | yes |
| `db.jsonAggWithoutTruncation` | yes | | yes |
| `db.returning` | | | yes |
| `db.insertOnConflictSkip` | | | yes |
| `db.insertOnConflictWithoutTarget` | | | yes |
| `db.insertOnConflictTarget` | | | yes |

MySQL and MariaDB have none of the three `db.insertOnConflict…` keys. `ON DUPLICATE KEY UPDATE` fires on any unique key, so it cannot be limited to named conflict columns (`db.insertOnConflictTarget`). Skipping a conflicting row would need `INSERT IGNORE`, which also turns foreign-key and `NOT NULL` errors into warnings, so the adapter refuses it (`db.insertOnConflictSkip` and `db.insertOnConflictWithoutTarget`). Each driver, MySQL's and SQLite's, declares `conn.interactiveTransactions`; MariaDB's driver is MySQL's. The adapters declare none.

Each package exports the row and the driver's list from `/contract-builder` and `/config`:

| Package | Version list | Driver list |
| --- | --- | --- |
| `@prisma/orm-mysql` | `mysql8_4` | `mysqlDriver` |
| `@prisma/orm-mariadb` | `mariadb10_11` | `mariadbDriver` |
| `@prisma/orm-sqlite` | `sqlite3_38` | `sqliteDriver` |

The list is required, with no default:

- A TypeScript contract lists them in `defineContract`: `defineContract({ requiredCapabilities: [...mysql8_4, ...mysqlDriver] }, …)`.
- A Prisma schema lists them in the config's contract entry: `contract: { path: './prisma/contract.prisma', requiredCapabilities: [...mysql8_4, ...mysqlDriver] }`. A bare `.prisma` path is refused with the entry to write, and a `.ts` path with `requiredCapabilities` beside it is refused.
- A config that builds its contract source itself with `prismaContract` passes `requiredCapabilities` to it. A source given no list is not refused: it emits a contract that requires nothing (`[]`), so each feature that needs a capability is refused when it is used. This is a [known gap](../../projects/capabilities-by-database-version/deferred.md#a-contract-source-given-no-capabilities-is-not-refused).

`prisma7Schema` is PostgreSQL's only; these targets have no Prisma 7 schema source.

A missing list in `defineContract` or the config's entry is a type error. A missing or empty list there is refused at run time with `CONTRACT.ARGUMENT_INVALID` and the line to write with its import. For a Prisma schema given by its path alone:

```text
A Prisma schema lists the capabilities it requires in the config. Replace contract: './prisma/contract.prisma' with:

contract: { path: './prisma/contract.prisma', requiredCapabilities: [...mysql8_4, ...mysqlDriver] }

import { mysql8_4, mysqlDriver } from '@prisma/orm-mysql/config';
```

The checks are PostgreSQL's (see [Where each check happens](#where-each-check-happens)), except how the version is read. Signing and the migration commands read the version with `SELECT VERSION()` on MySQL and MariaDB and `SELECT sqlite_version()` on SQLite, and compare the leading version numbers: MySQL `8.4.3-log` reads as 8.4.3, which reads with the row `'8.4'`. A database older than MySQL 8.4, MariaDB 10.11 or SQLite 3.38 is refused:

```text
This release of Prisma requires MySQL 8.4 or later. This database runs MySQL 8.0.36. Upgrade the database to MySQL 8.4 or later.
```

A MySQL-compatible server is judged by the version it reports. These setups are refused, each with its remedy; [ADR 335](../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md#signing-checks-the-database) links each vendor's documentation:

- MySQL 8.0 to 8.3, and MariaDB before 10.11: upgrade the database.
- Aurora MySQL 3, which reports a MySQL 8.0 version: move to Aurora MySQL 8.4.
- TiDB, which reports `8.0.11-TiDB-…` by default: set its `server-version` setting to 8.4 or later.
- Vitess before 23, which reports an older version by default: set `mysql_server_version`, or move to Vitess 23, whose default is 8.4.
- A server behind ProxySQL when ProxySQL answers `SELECT VERSION()` itself, which it does when `mysql-select_version_forwarding` is 0, or 2 and it cannot forward: set it to 1, which always forwards the statement to the server, or to its default, 3, which forwards it whenever it can and otherwise still forwards it.

SQLite's version is that of the SQLite library in the process that runs the command, for Node usually the SQLite it bundles. The client's compile-time and start-up checks of the `conn.` keys run on every SQL client.

## MongoDB

A MongoDB contract lists no capabilities, and MongoDB's components declare none.

## Capabilities that choose how includes load

The ORM client loads includes with one query, a correlated subquery per include that aggregates the related rows into JSON, only when the contract requires all three of `db.jsonAgg`, `db.outerReferencesInDerivedTables` and `db.jsonAggWithoutTruncation`. When any of the three is missing, the client loads includes with one query per relation: it reads the parent rows, then the related rows of all those parents in one statement per include, and joins them in memory. A very large set of parents is split: each statement carries at most 10 000 bound parameters and about 1 MiB of key values. Every parent table in the include tree needs a primary key or a unique key with no nullable column; without one the read fails with `ORM.ROW_IDENTITY_MISSING`. There is no user switch between the two ([ADR 164](../architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md)). The PostgreSQL, MySQL and SQLite version lists have all three. MariaDB's has only `jsonAgg`.

## Extension capability keys

Extensions declare no capabilities, and the extension descriptor has no field for them ([ADR 335](../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)). The namespacing rule of [ADR 117](../architecture%20docs/adrs/ADR%20117%20-%20Extension%20capability%20keys.md), under which an extension's keys would go under its own namespace such as `pgvector`, is background only.

## Maturity and versioning of keys

- A capability has no maturity level of its own. It has the level of the package that publishes it ([ADR 330](../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md)).
- There are no feature flags. A capability that is not ready ships in a package below Generally Available, or under a name that starts with its level, such as `preview_`.
- A capability key is immutable once published. A new capability can be added in any release, as a new version's list. Changing what a published key means requires a new key. The prefixes changed once, before 8.0: the release candidates wrote `sql.` and `postgres.` keys, which said whose vocabulary a key came from, not who provides it. The one-time `contract-hash-inputs` upgrade script rewrites them.

## References

- [ADR 335: A contract lists the capabilities it requires](../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)
- [Capability gating](../architecture%20docs/patterns/capability-gating.md)
- [Extensions Glossary](./extensions-glossary.md)
