# ADR 335 — A contract lists the capabilities it requires

**Status:** Accepted
**Date:** 2026-11-27
**Related:** [ADR 004 — Storage Hash vs Profile Hash](ADR%20004%20-%20Storage%20Hash%20vs%20Profile%20Hash.md), [ADR 332 — A hash covers what a contract means](ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md), [ADR 222 — Version support policy](ADR%20222%20-%20Version%20support%20policy.md), [ADR 269 — PSL mixins](ADR%20269%20-%20PSL%20mixins.md)

## At a glance

A PostgreSQL contract lists every capability it requires. Prisma exports the list each PostgreSQL version provides and the list the driver's connection provides, and the author spreads them:

```ts
import { defineContract, postgres17, postgresDriver } from '@prisma/orm-postgres/contract-builder';

export const contract = defineContract({
  requiredCapabilities: [...postgres17, ...postgresDriver],
  // models…
});
```

A contract written in the Prisma schema language lists them in a `capabilities` block. The same lists are there as mixins, included with `+`:

```prisma
// use prisma-8

capabilities {
  +postgres17
  +postgresDriver
}

model User {
  id Int @id
}
```

Both contracts store the same list, so they have the same profile hash. A Prisma schema may still list its capabilities in the config instead, beside the path, until Prisma 9.0:

```ts
contract: {
  path: './prisma/contract.prisma',
  requiredCapabilities: [...postgres17, ...postgresDriver],
},
```

MySQL, MariaDB and SQLite contracts list theirs the same way, from their own packages. Each name below is both a list the package exports and a mixin a `capabilities` block includes:

| Package | Version lists | Driver list |
| --- | --- | --- |
| `@prisma/orm-postgres` | `postgres15` to `postgres18` | `postgresDriver` |
| `@prisma/orm-mysql` | `mysql8_4` | `mysqlDriver` |
| `@prisma/orm-mariadb` | `mariadb10_11` | `mariadbDriver` |
| `@prisma/orm-sqlite` | `sqlite3_38`, `sqlite3_39` | `sqliteDriver` |

`prisma db sign` refuses a database that does not provide what the contract requires of it. The example supposes a capability, `db.mergeReturning`, that PostgreSQL has from version 17; today all four supported PostgreSQL versions provide the same capabilities:

```text
Your contract requires database capabilities first available in PostgreSQL 17 (db.mergeReturning), but this database runs PostgreSQL 15.4. Either upgrade the database, or remove them from your contract's required capabilities.
```

## Decision

Capabilities are a contract's dependencies. A database version or a connection **provides** a capability, and a contract **requires** it. Those two words are used everywhere, as package managers use them (`Provides` and `Requires` in RPM, `Provide-Capability` and `Require-Capability` in OSGi).

The three rules below apply to every SQL database: PostgreSQL, MySQL, MariaDB and SQLite. MongoDB declares no capability yet (see Consequences).

1. **The author writes the whole list.** The list holds every capability the contract requires. Nothing is added to it, so a capability a message names is one the author can find in their own source. A list that is written must not be empty, and each entry is a capability key, a string. A key that starts with `db.` names a capability of the database and one that starts with `conn.` a capability of the connection (see "Each key names its provider"). The one exception, until Prisma 9.0, is a PostgreSQL contract with no list, which gets a fixed default and a warning (see "A PostgreSQL contract with no list keeps working until Prisma 9.0"). One known gap: a contract source the config builds itself with `prismaContract`, given no list, for a schema with no `capabilities` block, is not refused when the config uses the framework's own `defineConfig`, and emits a contract that requires nothing. A release of 8.x may warn about it; refusing it has to wait for Prisma 9.0, because it would stop a project that emits today.
2. **A signed database provides them.** Verification checks the connected database against the contract's database capabilities before a signature is written. The client then checks only the signature.
3. **The client's connection provides the rest.** The client offers what the contract requires and nothing more. The adapter and driver it is built from are checked against the contract when the code is compiled and when the client's runtime is created, on first use.

### Each capability is provided by one side, and declared by the component that knows the fact

| Fact | Declared by | Example |
| --- | --- | --- |
| What the database provides, by version | Target | `db.lateral` on PostgreSQL 15 to 18 |
| What the connection provides | Driver | `conn.interactiveTransactions` |
| Nothing | Adapter | |

Each target holds a table of which version provides which capability (`postgresCapabilitiesByVersion`, `mysqlCapabilitiesByVersion`, `mariadbCapabilitiesByVersion`, `sqliteCapabilitiesByVersion`). A table's key is a whole major version (`15`) or a major and minor version (`'8.4'`), and the facade exports each row as a list of keys, named after the database and the version with `_` for the dot: `postgres17`, `mysql8_4`, `sqlite3_38`. Whether PostgreSQL 17 has a feature is a fact about PostgreSQL, the same for every adapter, so the target declares it. The table is also where the refusal's "first available in PostgreSQL 17" comes from. A database reads with the highest row that is not newer than its version. PostgreSQL's table has one row for each supported version, 15 to 18, and the four rows are equal today. MySQL's and MariaDB's tables have one row each, their oldest supported version. SQLite's has two: 3.38, its oldest supported version, and 3.39, which added `FULL JOIN` and `RIGHT JOIN` (`db.fullJoin`, `db.rightJoin`). A table gains a row only when a feature needs a newer version.

How the connection's capabilities are declared:

- **The driver declares them.** The driver declares what its connection provides (`postgresDriverCapabilities`, `mysqlDriverCapabilities`, `sqliteDriverCapabilities`), and the facade exports it as a list of keys: `postgresDriver`, `mysqlDriver`, `sqliteDriver`. MariaDB's driver is MySQL's, and its facade exports the same list as `mariadbDriver`.
- **They are a fact about the whole path to the database.** The author includes the list for their connection path.
- **Poolers.** For every path Prisma supports today, including a pooler in transaction mode, which gives a client one server connection for the whole of a transaction, that is the driver's list. A pooler in statement mode disallows transactions of more than one statement, so it is a path that provides no interactive transactions; Prisma supplies no list for it.
- **Adapters declare none.** No capability of any SQL database is a fact about the adapter.

A capability is a yes-or-no fact that a query client reads to decide what it offers or how it writes a query. New operations and data types are not capabilities; they go through the operation registry and the codecs. Extensions declare no capabilities, and nothing an extension declares enters a contract.

### Each key names its provider

A key's prefix says who must provide the capability: `db.` the database, `conn.` the connection. Each side is checked once, by whoever can see it. Signing checks `db.` keys against the connected database, and the client checks `conn.` keys against its own driver and adapter.

So signing needs one rule: it succeeds only if the database's version provides every `db.` capability the contract requires. A key that no version of the target's table provides, such as a typo or a capability a later release added, is not provided by this database either, and signing refuses it like any other:

```text
Your contract requires unrecognized database capabilities (db.someNewThing). They are not provided by any known PostgreSQL version. Remove them from your contract's required capabilities.
```

No list of every key is needed anywhere. Signing asks only whether this database provides each key the contract requires.

The prefixes only select which keys each check compares: signing takes the `db.` keys, and the client takes the `conn.` keys. Any string is a capability key, and a key with another prefix is stored, hashed and read like any other, and no check selects it. The prefixes of the release candidates said whose vocabulary a key came from instead (`sql.` shared by the SQL targets, `postgres.` PostgreSQL's own), so nothing could tell an unknown database capability from a connection's.

### How the list is written and where

A capability in the list is its key, such as `db.returning`. The author removes one by leaving it out, for example by filtering a version's list. Leaving a capability out is also how an author turns off a strategy that needs it: without `db.jsonAgg`, the ORM client loads includes with one query per relation instead of one query. `contract.json` stores the keys the list names in the field `requiredCapabilities`, as a list sorted and without duplicates, and never a database version:

```json
"requiredCapabilities": ["conn.interactiveTransactions", "db.lateral", "db.returning"]
```

The stored list is the list the author writes, so no route converts it. Runtime drivers and runtime adapters still declare `capabilities`, as lists of keys, because the client checks its connection against them (see "The client checks its connection, and only that"). The contract's type gives the list as an array of the union of its literal keys, intersected with the `readonly string[]` every contract declares: `readonly string[] & readonly ('conn.interactiveTransactions' | 'db.returning')[]`. It is the same whether the contract is built in TypeScript or read from the generated `contract.d.ts`, so a method that needs a capability exists only when its key is in the list. A union cannot be sorted at the type level, so a type-level check asks whether a key is in the list (`HasCapabilities`), never where.

The list belongs in the contract's own source:

- **A TypeScript contract** lists it in `defineContract`.
- **A Prisma schema** lists it in its `capabilities` block. Each member is a key, such as `db.returning`, alone on its line, or an inclusion, such as `+postgres17`. A contract has at most one block, written at the top level of one of its files, and the block must hold at least one key. The block's keys, with its inclusions placed, are the list.
- **A Prisma schema may instead list it in the config**, beside the path: `contract: { path, requiredCapabilities }`. That form keeps working until Prisma 9.0. The list is in one place or the other: a schema with a block whose config entry also has a list is refused with `CONTRACT.ARGUMENT_INVALID`, even when the two lists are equal. The message names the schema file and the config entry, and says to delete the `requiredCapabilities` line beside the contract path to keep the block.
- **A Prisma schema that lists them in neither place** is refused when its contract is loaded, with `CONTRACT.ARGUMENT_INVALID` and the block to add; emit and the editor report it at the start of the first schema file, in sorted path order. Whether a schema has a block is known only once it is read, so the config entry may leave the list out and give the path alone, and the config still loads. An empty list in the config entry is refused when the config loads. On PostgreSQL, until Prisma 9.0, such a schema gets a default instead (see "A PostgreSQL contract with no list keeps working until Prisma 9.0").

  The two cases on MySQL, with a schema that has no `capabilities` block:

  ```ts
  // Refused when the config loads: the list is empty. The message says to delete it and add the block.
  contract: { path: './prisma/contract.prisma', requiredCapabilities: [] },

  // The config loads; refused when the contract is loaded, with the block to add.
  contract: './prisma/contract.prisma',
  ```

- **A Prisma 7 schema** has no block. Its list is written in `prisma7Schema(path, { requiredCapabilities })`.

Every route hands the same list to the source that reads the contract, so every route produces the same contract. The SQL family's own source options (`prismaContract`, `prisma7Contract`) take the same list of keys.

The block writes a key only as two names joined by one dot, the prefix and the capability, which is the form of every key Prisma publishes. A list in TypeScript or in the config may hold any string, as above. Removing the config option at 9.0 must decide what happens to keys of any other form. A key in the block is never resolved as a reference: `db.returning` is a key even when the schema has a namespace `db`.

Writing every key by hand always works, but a schema usually includes the lists Prisma supplies. Each SQL facade supplies the lists it exports as mixins of the same names ([ADR 269](ADR%20269%20-%20PSL%20mixins.md)), so `+postgres17` means the keys of `postgres17`, from the same constant. A supplied mixin is data, a name, its keys and a one-line description, not schema text. The rules of mixins apply: a key the block gets twice, written twice or included twice, is an error. So `+postgres17` with `+postgres18` is refused, where `[...postgres17, ...postgres18]` in TypeScript is accepted and stored without duplicates. To leave a key out of a version's list, the author writes the keys, or declares a `capabilities mixin` of their own and includes that.

The facade passes its mixins to the contract source it builds (`prismaContract`, as the option `capabilityMixins`), not to the stack. Each facade's `/config` entry point exports them as `capabilityMixins`, for a config that builds its source itself. Until Prisma 9.0, the PostgreSQL `defineConfig` also builds a `prismaContract(path)` given to it with no list again, with its mixins, as part of the default for a missing list (see "A PostgreSQL contract with no list keeps working until Prisma 9.0"). From Prisma 9.0, an author who builds `prismaContract(path)` themself passes the exported `capabilityMixins` to it. Any other source given none reports `+postgres17` as a mixin it cannot find; a block that writes its keys still works.

`prisma orm init` writes the whole list into a new project, from the newest version's list and the driver's: in a Prisma schema's `capabilities` block (`+postgres18`, `+postgresDriver`), with the config naming the path alone, or in `defineContract` for a TypeScript contract. A project that keeps its Prisma 7 schema gets the list in `prisma7Schema`.

No code adds what a component provides to a contract. Control descriptors, pack refs and runtime target descriptors have no `capabilities`, contract emit merges nothing into the list, and a contract source receives no capabilities from the stack it is loaded with. The config's adapter and driver are the stack that migrates, not the stack the application runs on, so they have no say in what the application requires. That is also why the supplied mixins come through the contract source: the configured driver must not decide what `+postgresDriver` means. Supplying a mixin adds nothing to a contract; a contract requires only what its block names.

A [contract space](ADR%20212%20-%20Contract%20spaces.md) is a set of tables with its own contract and migrations in the same database. Rule 1 is about the contract an author writes; a contract space Prisma ships lists what its own tables (the contract signatures and the ledger) use. PostgreSQL's lists `db.checkConstraint` and `db.scalarList`. SQLite's uses nothing a capability gates beyond what the oldest supported version has, so its list is empty. MySQL and MariaDB have no such space yet; they still create these tables on first use. The runner's check of the database's version refuses a database older than the oldest supported version before it creates any of these tables.

### Signing checks the database

A SQL target may implement `databaseCapabilitiesNotProvided`. It receives the contract and the introspected database, and returns what the database lacks as data: the database's name and version, and a list of findings, such as the capabilities it lacks with the first version that provides each, and the capabilities no known version provides. From there:

- The framework renders that data into the message the CLI prints and the runner's failure carries.
- The SQL family's schema verification, which `db verify` and `db sign` run, calls the hook and fails on its answer under its own code, `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED`. No control policy and no strict setting can turn that failure into a warning.
- `db update`, `db init` and `db migrate` are refused until the database provides what the contract requires, so the refusal is the first thing to fix. The CLI gives no drift advice for the refusal itself, because no command changes a server's version, and none for other differences found in the same run. Those differences are still listed, and the next run gives their advice once the refusal is gone.
- A target that implements the hook must therefore also refuse in its runner, as every SQL target does; otherwise the CLI would withhold advice for commands that would have worked.

Each SQL target's runner behind `db migrate`, `db update` and `db init` reads the database's version once and checks every contract space before any space's operations run. It fails with `MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED` and sends nothing that changes the database.

No message needs a version the author stated: each speaks of the first version that provides a capability, which the table answers, or says that no known version provides it. Every `db.` key the contract requires is checked against the database. A database older than the table's first version is refused whatever the contract requires, on every SQL database:

```text
This release of Prisma requires MySQL 8.4 or later. This database runs MySQL 8.0.36. Upgrade the database to MySQL 8.4 or later.
```

A database newer than the last version is treated as the last. Versions compare part by part, a missing part counting as 0, so MySQL 8.4.3 reads with the row `'8.4'`.

How a target reads the version:

- Where the database reports the version as a number, the target reads the number: PostgreSQL's `server_version_num`.
- Otherwise it reads the leading numbers of the database's version text: `SELECT VERSION()` on MySQL and MariaDB (`8.4.3-log` reads as 8.4.3), and `SELECT sqlite_version()` on SQLite.
- Text it cannot read is refused, naming the statement that reports the version: "Prisma could not read this database's MySQL version, so it cannot check that the database provides what your contract requires. Check that the connection reaches a MySQL database, and that SELECT VERSION() returns its version there."
- No setting relaxes the check.

So a MySQL-compatible server is judged by the MySQL version it reports:

| Server | Reports by default | Refused | Remedy | Source |
| --- | --- | --- | --- | --- |
| Aurora MySQL 3 | A MySQL 8.0 version | Yes | Move to Aurora MySQL 8.4, which reports 8.4 | [Aurora MySQL version numbers](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/AuroraMySQL.Updates.Versions.html) |
| TiDB | `8.0.11-TiDB-…` | Yes | Set its `server-version` setting to 8.4 or later | [TiDB's `VERSION()`](https://docs.pingcap.com/tidb/stable/information-functions) |
| Vitess 23 and later | 8.4 | No | | [Vitess 23 release notes](https://vitess.io/blog/2025-11-04-announcing-vitess-23/) |
| Vitess before 23 | A version older than 8.4 | Yes | Set `mysql_server_version` to the MySQL version of the servers behind it, or move to Vitess 23 | [Vitess 23 release notes](https://vitess.io/blog/2025-11-04-announcing-vitess-23/) |
| ProxySQL | The server's version (`mysql-select_version_forwarding` is 1, or the default 3) | No | | [ProxySQL's MySQL variables](https://proxysql.com/documentation/global-variables/mysql-variables/) |
| ProxySQL, forwarding set to 0, or to 2 when it cannot forward | Its own `mysql-server_version`, 8.0.11 by default since ProxySQL 2.6 | Yes | Set `mysql-select_version_forwarding` to 1 or 3 | [ProxySQL's MySQL variables](https://proxysql.com/documentation/global-variables/mysql-variables/) |

A setting that makes a server report 8.4 is right only when the server behaves as MySQL 8.4 does for the features in its table.

SQLite has no server: its version is that of the SQLite library linked into the process that opens the file, so signing checks the library of the process that signs, not of the application. That is accepted. Node bundles its own SQLite: the repository's Node 24.22.0 bundles 3.53.4, and every Node 24 release bundles a SQLite newer than 3.38 ([Node 24 changelog](https://github.com/nodejs/node/blob/main/doc/changelogs/CHANGELOG_V24.md), the `deps: update sqlite` entries). So the check catches what matters: a Node built to use an older SQLite library of the system. "Upgrade the database" means upgrading that library, usually by upgrading Node.

### The client checks its connection, and only that

The runtime keeps the contract's capabilities as the contract lists them. It does not merge the capabilities of its target, adapter, driver or extensions over them.

The client checks only the `conn.` keys; signing answers for the `db.` keys. The check reads the sets the client's driver and adapter declare, and no SQL adapter declares any. The SQL runtime runs it against the adapter and driver it was given, when it is created, so every SQL client runs it, however it was created. A driver that declares no capabilities provides none.

- **At compile time,** creating a client from a contract whose type is known and whose connection lacks a required capability is a type error that names the capability. A helper that passes on a contract type it does not know yet compiles, and is checked at run time.
- **When the client's runtime is created,** the same comparison runs on the values in `contract.json` and logs one warning per runtime, when the runtime is constructed, before it uses the database (the signature warning comes later, on the first use of the database): once for most clients. `postgresServerless` creates a runtime for each `connect()`, and a connection belongs to one request, so it warns from its first `connect()` only, once per client, not once per request. Its code is `CONTRACT.CAPABILITIES_NOT_PROVIDED`. It goes to the same `log` as a signature that does not match, and `verifyContractSignature: false` turns both off.

```text
Your contract requires `conn.interactiveTransactions`, which this client's connection does not provide. Remove it from your contract's required capabilities, or connect with a driver that provides it.
```

The client does not read the database's capabilities at connect time. A database changed after it was signed is found by `db verify`.

### A feature the contract declares no dependency on is unavailable

A method or a schema feature that needs a capability the contract does not require is refused, on every SQL database. Where the type system can see the need, as with `transaction()` on the PostgreSQL, MySQL, MariaDB and SQLite clients, it is also a type error. Some features need a capability only in some calls and are refused only then: `upsert()` without `db.insertOnConflictTarget` writes a conflict clause that names no columns, and is refused only when another unique key could collide. Every such refusal but one has this form, which says the feature is unavailable and how to enable it:

```text
`transaction()` is unavailable: your contract declares no dependency on `conn.interactiveTransactions`. To enable it, add `conn.interactiveTransactions` to your contract's required capabilities.
```

One refusal has its own form. A nulls placement on an index column needs `db.indexNullsOrder`, which no MySQL, MariaDB or SQLite version provides, so a contract that reaches this refusal is usually on a database that cannot hold a nulls placement in an index, where adding the key is the wrong fix. Its message names the field and the key, says why, says to remove the nulls placement and keep the direction, and says to add the key only where the database provides it:

```text
The nulls placement of index field "Post.title" needs the capability `db.indexNullsOrder`, which the contract does not require. A database that does not provide it cannot store a nulls placement in an index. Remove `nulls` from the field and keep its direction, or write the plain field if no direction is left. If your database provides `db.indexNullsOrder`, add it to the contract's required capabilities instead.
```

### A contract that leaves out the connection's capabilities is told where the feature is used

An author who includes only the database's list, such as `capabilities { +postgres17 }`, gets a contract in which `transaction()` and every other feature that needs the connection is unavailable. Nothing warns when the contract is emitted or the client is created. The author is told where they use the feature: calling `transaction()` is a type error when the contract's type is known, and is otherwise refused with the `transaction()` message above, which names the key to add. `prisma orm init` writes the driver's list into every new project, so a project starts with it.

### A PostgreSQL contract with no list keeps working until Prisma 9.0

A project whose PostgreSQL contract lists no capabilities, as every release candidate up to `8.0.0-rc.25` wrote it, needs no change for the missing list when it upgrades: it keeps type-checking and emitting. It gets a warning that says what to change. This applies to PostgreSQL only, and holds for a project whose config goes through the PostgreSQL package's `defineConfig`, which is how projects are assumed to be written. Under the framework's own `defineConfig`, where the config names the target, adapter and driver by hand, nothing warns. A TypeScript contract still gets the default there, because `defineContract` applies it; a Prisma schema gets none, and its contract requires nothing. The upgrade instructions give the line to add.

MySQL, MariaDB and SQLite get no default. The default exists only to keep existing projects working, and these targets are Early Access ([ADR 330](ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package%27s%20version%20and%20an%20API%27s%20name.md)), a level at which any release may break them. On them, a `defineContract` with no list is a type error, and a missing or empty one is refused at run time with `CONTRACT.ARGUMENT_INVALID` and the line to write. A Prisma schema that lists its capabilities nowhere is refused as "How the list is written and where" says.

- **A missing list gets a fixed default, until Prisma 9.0.** The facade uses PostgreSQL 18's list and the driver's, and the CLI commands that load the contract's source, `prisma contract emit` among them, warn once (`CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED`) with what to add. For a Prisma schema with neither a block nor a list in the config, that is the `capabilities` block; for a TypeScript contract or a Prisma 7 schema, it is the line and its import. Loading a contract file outside the CLI, as an application does, prints nothing. The facade applies the default after reading the schema, since only then is it known whether the schema has a block, and the warning is given for the contract the source returns at the end, after the control policy is applied. From Prisma 9.0 PostgreSQL refuses where it now warns, as MySQL, MariaDB and SQLite do.
- **The default stays PostgreSQL 18's list for all of Prisma 8,** also when Prisma supports a newer version. If it followed the newest version, adding PostgreSQL 19 in a minor release could change what such a contract requires, and so its profile hash, without its author changing anything. `db verify` would then fail until the database was signed again, and signing would be refused on any server older than 19. `prisma orm init` still writes the newest version's list, because a new project has no signed database. A test pins the default's keys.
- **A stored contract is rewritten once, not read as it was.** A release candidate's `contract.json` and its migration snapshots store the list as `capabilities`, with the old prefixes. Development builds before `8.0` stored `requiredCapabilities` grouped by provider (`{ "db": { "returning": true } }`). Reading either is refused, and the message says that an earlier release wrote it, in a format this release no longer reads, and links the error reference, which says how to run the one-time upgrade script `contract-hash-inputs` and what comes before and after it. A snapshot is refused earlier, because its storage hash was computed by the old hash rules; the same script fixes both. The script renames the field, gives each key its provider (`sql.interactiveTransactions` becomes `conn.interactiveTransactions`, every other key `db.`), drops the flags this design removed, such as `postgres.jsonAgg`, writes the sorted list, and computes the profile hash again. It writes a development build's grouped form as the list too, and leaves a contract already in the list form unchanged. Users run that script once anyway, for the hash rules of [ADR 332](ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md). The check looks at the field, not at the file's format version, so a file the script rewrote reads.

## Consequences

- **A supported version's list does not change within a major version.** Adding a capability to PostgreSQL 17's list would change what every contract that spreads it requires without its author changing anything, so a database signed before was not checked against it. The profile hash covers the capability list ([ADR 332](ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)), so every such database would also have to be signed again. A feature that needs a newer database can arrive in a minor release only with a new version's list. A test pins each list, and the driver's.
- **A change of driver list means signing again.** The profile hash covers every key the contract requires, `conn.` keys included ([ADR 332](ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)), although signing checks none of the `conn.` keys. So when an author changes the driver list a contract spreads to one that differs, the contract gets a new profile hash: `db verify` reports the database as signed for other capabilities, and each client logs `CONTRACT.SIGNATURE_MISMATCH` when it first uses the database, until the database is signed again, with `prisma db sign` or `prisma db update` where its change policy allows them. Every driver list is `conn.interactiveTransactions` alone today, so this cannot happen yet. A driver's list is fixed within a major version for the same reason a version's list is.
- **All four PostgreSQL lists are equal today.** No feature Prisma supports needs a version above 15. The list is asked for now, so that a version's list that does differ finds contracts that already say what they require. MySQL and MariaDB have one row each. SQLite has two, because `FULL JOIN` and `RIGHT JOIN` need 3.39.
- **The minimum version is the oldest supported version, and the table's first row, on every SQL database.** `POSTGRES_MIN_SERVER_VERSION`, `MYSQL_MIN_SERVER_VERSION`, `MARIADB_MIN_SERVER_VERSION` and `SQLITE_MIN_VERSION` are each a constant in the target's `server-version-range` module, and a test checks that the table's first row is that constant ([ADR 222](ADR%20222%20-%20Version%20support%20policy.md)). The module imports nothing, so a facade's `init` entrypoint can read the constant without loading the target's code; PostgreSQL's does. MongoDB's `init` reads `MONGO_MIN_SERVER_VERSION` the same way, from MongoDB's `server-version` module. Signing and every runner enforce it, so a database older than the oldest supported version is refused, not used until something fails.
- **Setups that worked before are refused.** MySQL 8.0 to 8.3, MariaDB before 10.11, Aurora MySQL 3, TiDB with its default version text, Vitess before 23 with its default setting, and a server behind ProxySQL that answers `SELECT VERSION()` itself all report a version below the floor. Before this design nothing checked their version on MySQL, MariaDB or SQLite.
- **A newer release's capability is refused by an older one's signing.** A contract that requires a `db.` capability added in a later minor release cannot be signed by an earlier release, which reports it as unrecognized. That is the intent: the earlier release cannot check the database for it, and its query clients do not know the feature it gates.
- **The kinds of refusal are fixed in the framework.** The data a target returns names its findings: capabilities a version lacks, capabilities no known version provides, a server older than supported, a version that could not be read. A target that refuses for another reason, such as a MongoDB server that is not part of a replica set, needs a new kind and its wording added to the framework.
- **MongoDB declares no capability yet.** Its components declare none, so its contracts store none and nothing is checked. It follows this design when it needs a capability.

## Alternatives considered

- **The author states a version number (`databaseVersion: 17`) and an optional list of connection capabilities with a default.** Built first. The default put capabilities into a contract that its author never wrote, so a message that said "remove it from your contract" pointed at nothing they could see. The number also read as the exact version the database runs, when it is the oldest the contract supports.
- **A default list when none is written, kept for good.** The author never sees what the contract requires, so a message that names a capability points at nothing in their source. The default is kept, with a warning, only until Prisma 9.0.
- **Removing the default at `8.0`,** so that no capability is ever implied. Decided first, and reversed. Every project that still has no list would fail its next emit after upgrading, although nothing about its contract is wrong: the list it is asked to write is the one it already gets. What made the default dangerous was that it followed the newest version, and fixing it removes that. What is left is a requirement its author did not write, which the warning names, and code that stays for the whole major version. So the removal waits for a major version, where a project expects to change its source.
- **A default that follows the newest version Prisma supports.** Built first. Supporting a newer PostgreSQL version in a minor release could then change every contract that has no list.
- **Converting a release candidate's stored contract when it is read.** It would put a second migration of the stored format into every reader, beside the upgrade script users run anyway, and giving a key its provider needs each target's knowledge of which capability is the database's, which the framework's reader of stored formats must not have.
- **Refusing an unknown `db.` key when a contract is read.** Built first, and removed. It split one rule into two mechanisms: signing skipped keys no version provides and relied on the reader to refuse them. It also judged files nobody signs, such as migration snapshots and extension contracts, it needed a closed list of every key in every target's reader, and its message spoke of capabilities "this release of Prisma does not know", which nobody understands. Signing catches a typo: a contract that requires a capability no version provides cannot be signed, and a client whose database is not signed for its contract warns, as it does for any signature that does not match.
- **One name for both sides (`capabilities`).** "The contract's capabilities" reads as what the contract can do. Naming the direction is what every dependency manager does.
- **The list in the command settings (`db: { … }`).** The list is what the contract requires, so it belongs where the contract is written.
- **A Prisma schema's list only in the config.** The schema would not state what the contract requires, so a reader of the schema could not see it.
- **A list field in a schema block (`requiredCapabilities = [postgres17, postgresDriver]`).** It would invent a second way to name a set of members, where the schema language already has mixins, and mixins already give the rules a list needs: a key provided twice is an error, and nothing is overridden.
- **Supplied mixins carried by the stack, from the target and the driver.** The configured driver would decide what `+postgresDriver` means, and the config's driver has no say in what the application requires.
- **Supplied mixins written as schema text and parsed.** Every position lookup would have to handle a file the author cannot open. The facade holds the lists as values, so it hands them over as values.
- **Storing the list grouped by provider (`{ "db": { "returning": true } }`).** Built first. It came from the replaced negotiation design, where a capability could have a value other than yes or no. It repeated each key's prefix, gave `false` the meaning of absent, and needed a conversion from the keys the author writes.
- **Warnings for a contract that leaves out the connection's capabilities.** `CONTRACT.CONNECTION_CAPABILITIES_NOT_LISTED` when a command loads a contract that requires no `conn.` key, and `CONTRACT.CAPABILITIES_NOT_REQUIRED` when a client's driver provides a `conn.` key the contract does not require. Rejected because:
  - They are not needed: the type error and the refusal above already tell the author where they use the feature, and `init` writes the driver's list.
  - A start-up log is the wrong place for a fault in how the contract was written. `CONTRACT.CAPABILITIES_NOT_PROVIDED` stays a start-up warning because it is different: the contract requires a capability the connection lacks, so a feature the application relies on would fail at run time. A capability the connection provides that the contract leaves out is not a fault: the contract simply does not use it.
  - They needed a way to quieten them for an author who leaves the list out on purpose, and every such way adds state to the contract or the client.
  - The case that motivated them was wrong: a pooler in transaction mode holds one server connection for the whole of a transaction, so the driver's list is right behind it.
- **A profile hash over the `db.` keys only.** Signing checks only those keys, so a hash over them alone would let an author change driver list without signing again. Rejected: the framework computes the hash and does not know the `db.` prefix, which belongs to the SQL family, so hashing the two kinds of key differently needs either SQL vocabulary in the framework or a hook from the family. One rule over the whole list is simpler, and a change of driver list is rare. The hash rules are fixed within a major version (ADR 332), so after 8.0.0 this could change only at Prisma 9.
- **Reading the database's capabilities when the client connects.** The signature is the one check of the database. A second check costs a query at every start, which matters on serverless platforms.
- **Removing `transaction()` from the type of a client whose contract lacks the capability.** Helpers that wrap a client with a contract type they do not know yet stopped compiling.
