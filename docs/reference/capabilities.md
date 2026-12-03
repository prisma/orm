# Capabilities Reference

A capability is a fact that a database version or a connection provides, and that a contract requires, such as `RETURNING` or interactive transactions. On PostgreSQL the author lists the capabilities the contract requires as keys, such as `db.returning`; on MySQL, MariaDB and SQLite the contract takes its adapter's fixed list at emit, and a MongoDB contract lists none. `contract.json` stores them in `requiredCapabilities`, as the list of keys, sorted and without duplicates:

```json
{
  "requiredCapabilities": ["conn.interactiveTransactions", "db.distinctOn", "db.returning"]
}
```

The query builder and the ORM client offer a feature only when the contract lists its key. The list is fixed when the contract is emitted. Nothing adds to it at run time, and the client does not ask the database.

The decision record is [ADR 335](../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md).

## Who declares a capability

On PostgreSQL, each capability is declared by the component that knows the fact:

| Component | Declares | Example |
| --- | --- | --- |
| Target | What the database provides, by version | `db.lateral` on PostgreSQL 15 to 18 |
| Driver | What the connection provides | `conn.interactiveTransactions` |

No PostgreSQL capability is declared by the adapter, and extension packs declare none. On MySQL, MariaDB and SQLite, the adapter declares a fixed list that emit writes into every contract, and the target and the driver declare none. The client's runtime still checks the contract's `conn.` keys against the adapter and the driver. That check cannot fail, because the contract's list is the adapter's own list. There is no compile-time check yet. MongoDB's components declare none (see [MySQL, MariaDB, SQLite and MongoDB](#mysql-mariadb-sqlite-and-mongodb)).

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
| `db migrate`, `db update`, `db init` | The same, for every contract space, before anything runs | `MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED`; nothing is changed |

Every `db.` key the contract requires is checked against the database. A server older than PostgreSQL 15 is always refused. A server newer than the last row is treated as the last row. The refusal is a list: it names the first version that provides each missing capability, and separately the capabilities no known version provides:

```text
Your contract requires database capabilities first available in PostgreSQL 17 (db.mergeReturning), but this database runs PostgreSQL 15.4. Either upgrade the database, or remove them from your contract's required capabilities.
Your contract requires unrecognized database capabilities (db.someNewThing). They are not provided by any known PostgreSQL version. Remove them from your contract's required capabilities.
```

The CLI offers no `db update` for this refusal, since that cannot upgrade a server. [Error reference](./error-reference.md) has each code.

## MySQL, MariaDB, SQLite and MongoDB

These contracts take no version. They take a fixed list from their adapter, which emit writes into the contract:

- MySQL: `mysqlAdapterCapabilities`. It has no `returning`, `lateral` or `insertOnConflictTarget`: `ON DUPLICATE KEY UPDATE` fires on any unique key.
- MariaDB: MySQL's list without `db.outerReferencesInDerivedTables` and `db.jsonAggWithoutTruncation`. Like MySQL's, it has no `db.returning`.
- SQLite: `sqliteAdapterCapabilities`. It has `returning` and no `lateral`.
- MongoDB: no capabilities.

Each of the SQL lists holds `db.` keys and `conn.interactiveTransactions`. Each list does not change within a major version, because emit writes it into every contract and a change would change each contract's profile hash; a test pins it. Signing on these targets does not check the `db.` keys against the database yet.

## Capabilities that choose how includes load

The ORM client loads includes with one query, a correlated subquery per include that aggregates the related rows into JSON, only when the contract requires all three of `db.jsonAgg`, `db.outerReferencesInDerivedTables` and `db.jsonAggWithoutTruncation`. When any of the three is missing, the client loads includes with one query per relation: it reads the parent rows, then the related rows of all those parents in one statement per include, and joins them in memory. A very large set of parents is split: each statement carries at most 10 000 bound parameters and about 1 MiB of key values. Every parent table in the include tree needs a primary key or a unique key with no nullable column; without one the read fails with `ORM.ROW_IDENTITY_MISSING`. There is no user switch between the two ([ADR 164](../architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md)). PostgreSQL, SQLite and MySQL contracts have all three. MariaDB contracts have only `jsonAgg`.

## Extensions

Extensions declare no capabilities, and the extension descriptor has no field for them. Nothing an extension declares enters a contract's `requiredCapabilities`. An extension's operations and types go through the operation registry and the codecs ([ADR 335](../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)).

## Maturity and versioning of keys

- A capability has no maturity level of its own. It has the level of the package that publishes it ([ADR 330](../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md)).
- There are no feature flags. A capability that is not ready ships in a package below Generally Available, or under a name that starts with its level, such as `preview_`.
- A capability key is immutable once published. Changing what a published key means requires a new key. The prefixes changed once, before 8.0: the release candidates wrote `sql.` and `postgres.` keys, which said whose vocabulary a key came from, not who provides it. The one-time `contract-hash-inputs` upgrade script rewrites them.
- A published list, whether a database version's, a driver's or an adapter's, does not change within a major version. A change would alter what every contract built from that list requires, and with it each contract's profile hash. A new capability arrives in a minor release only in a new list, such as the list for a newly supported PostgreSQL version.

## References

- [ADR 335: A contract lists the capabilities it requires](../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)
- [Capability gating](../architecture%20docs/patterns/capability-gating.md)
