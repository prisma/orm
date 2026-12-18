# Capabilities by database version: design notes

Status: the design as built, kept current. Will Madden owns this work. [spec.md](spec.md) states what the project delivers and [plan.md](plan.md) its slices; this file holds the reasoning. The section "The problem" describes the code before this project.

## The problem

A contract lists the capabilities the application depends on, such as `sql.returning` or `sql.lateral`. The query builder and the ORM client offer a feature only when the contract lists its capability.

Today that list does not describe the user's database. Each adapter has one fixed capability list, and `contract emit` copies it into the contract:

```ts
// packages/3-targets/postgres/2-adapter/src/core/capabilities.ts
export const postgresAdapterCapabilities = Object.freeze({
  postgres: { lateral: true, jsonAgg: true, returning: true /* … */ },
  sql: { returning: true, lateral: true, jsonAgg: true /* … */ },
} as const);
```

Four things follow from this.

1. **One list has to fit every supported version.** The list can only name what the oldest supported version provides. A feature that needs a newer server, such as `MERGE … RETURNING` on PostgreSQL 17, cannot be offered at all. The minimum server version (`POSTGRES_MIN_SERVER_VERSION`, [ADR 222](../../docs/architecture%20docs/adrs/ADR%20222%20-%20Version%20support%20policy.md)) stands in for a statement of which version provides which capability.
2. **Nothing checks the running database.** `db sign` and `db verify` check the schema and the hashes. They do not check that the database provides the contract's capabilities. A PostgreSQL 13 database can be signed, and it fails later with a raw SQL error. Only `orm init --probe-db` compares the server version with the minimum, and it only warns.
3. **The profile hash in the contract signature proves nothing about the database.** The profile hash is a hash of the capability list. Signing records it, and the runtime compares it at connect time. Since the list comes from the adapter package and not from the database, a match shows only that the same list was signed.
4. **The runtime ignores the contract's list.** `createExecutionContext` (`packages/2-sql-family/5-runtime/src/sql-context.ts`) merges the capabilities of the target, the adapter, the driver and the extensions over the contract's capabilities. The stack wins. A runtime stack with more capabilities than the contract was emitted with turns them on.

This matters most for MySQL and MariaDB, where behaviour changes between versions, and not only by addition.

## What a capability flag is

Agreed 2026-11-25.

A capability flag is a yes-or-no fact about the environment that a query client, such as the SQL query builder or the ORM client, reads to decide what it offers or how it writes a query. The capability layer does not say which. Only the client knows whether it changes its interface, its behaviour, or both, depending on a flag.

The facts come from three places:

1. **The database itself:** the engine, its version, and the service it runs on. MySQL has no `RETURNING`. `MERGE … RETURNING` needs PostgreSQL 17. A managed service such as Aurora can differ from the version it reports.
2. **How that database is configured:** server settings, such as MySQL's `sql_mode` or the `GROUP_CONCAT` length limit behind `db.jsonAggWithoutTruncation`, and topology, such as a MongoDB replica set, which transactions need.
3. **The connection:** the adapter, the driver and the transport. It can narrow what the database offers: an HTTP driver has no interactive transactions, and a pooler in transaction mode, such as PgBouncer's, keeps no session state between transactions, although it holds one server connection for the whole of each transaction. It may also widen it, with batching or pipelining. With SQLite the driver embeds the engine, so it decides the first kind too.

The contract is where the application states what it requires, so it lists flags of all three kinds. What differs is which step checks them. Kinds 1 and 2 describe the database, and signing checks them. Kind 3 describes one connection to that database, and creating the client checks it. A database is often migrated over a direct connection and queried by the application over a pooler or an HTTP driver, so signing cannot answer for the connection the application will use.

Adding operations and data types is not a capability. It goes through the operation registry and the codecs. The flags extensions declare today (`pgvector.cosine`, `postgis.geometry`, `paradedb/bm25`, in each extension's `descriptor-meta.ts`) are read by nothing and are removed. How an extension's operation depends on the version of the database extension installed, such as HNSW indexes needing pgvector 0.5, belongs to the extension system.

## Scenarios the design must handle

Agreed 2026-11-25.

1. **A new project.** `orm init` connects to the user's PostgreSQL 17 database and sets up the project to match it.
2. **A feature the production database lacks.** The application uses `MERGE … RETURNING`, which needs PostgreSQL 17. Production runs 16. The design decides whether this is caught at type-check, at emit or at signing.
3. **The database is upgraded.** Production moves from PostgreSQL 16 to 17, and the user wants the features 17 adds.
4. **Environments run different versions.** Development runs PostgreSQL 17 locally, and production runs 16.
5. **The database loses a capability.** A backup is restored to an older server, or the application is pointed at a replica that runs an older version.
6. **A service differs from the version it reports.** Aurora, Neon or Supabase report a PostgreSQL version but differ from it in places.
7. **A setting changes behaviour.** MySQL's `sql_mode` changes how queries behave, without any change of version.
8. **A database extension's version matters.** HNSW indexes need pgvector 0.5. This belongs to the extension system, not to capability flags.
9. **The driver decides the engine.** With SQLite the library inside `node:sqlite` or `better-sqlite3` is the engine, so its version decides what is available.
10. **Topology decides a capability.** MongoDB transactions need a replica set. Atlas offers `$vectorSearch`, which a self-hosted server does not.
11. **We add or drop a version.** PostgreSQL 19 is released, or a version reaches end of life and we stop supporting it.
12. **The application connects to a database it has not signed.**
13. **The application queries over a narrower connection than the one it migrates over.** The application uses interactive transactions, so its contract requires them. Migrations run over a direct connection, and that database provides interactive transactions, so signing succeeds. The application then runs on Cloudflare Workers over an HTTP driver, which has no interactive transactions. The application fails to type-check, and at runtime the client reports the mismatch as it reports a signature that does not match.

## The design

### The contract states the capabilities it requires, never a version

The contract keeps a list of capability keys, `requiredCapabilities`. It does not store a database version. A capability is the requirement; a version is one way a database comes to satisfy it. A contract written for PostgreSQL 15's list can be signed on PostgreSQL 17 unchanged, and upgrading the database does not change the contract or its hashes.

### Each capability is declared by the component that knows the fact

| Fact | Declared by | Example |
| --- | --- | --- |
| What the database provides, by version | Target | `db.lateral` on PostgreSQL 15 to 18 |
| What the connection provides | Driver | `conn.interactiveTransactions` |

The target holds the table of which version provides which capability. Whether PostgreSQL 17 has a feature is a fact about PostgreSQL, the same for every adapter, and the table is also where the message "first available in PostgreSQL 17" comes from. A behaviour that a later version drops is a capability the later row does not have. No PostgreSQL capability is a fact about the adapter. Extensions declare no capabilities.

Each key names its expected provider: `db.` for the database, `conn.` for the connection. Signing checks the `db.` keys, and the client checks the `conn.` keys.

### The author writes the whole list

The author spreads the lists Prisma exports for a database version and for the driver:

```ts
requiredCapabilities: [...postgres17, ...postgresDriver]
```

A capability is removed by leaving it out. From `8.0` there is no default, and a written list must not be empty, so every capability a message names is one the author can find in their own source. `orm init` writes the list for a new project, from the newest version's list and the driver's. Until `8.0` a contract with no list gets that same list and a warning with the line to add, so release candidate projects keep emitting.

A contract written in TypeScript states the list in `defineContract`. A contract written in the Prisma schema language states it in the config's contract entry, beside the file path, until the schema language has syntax for it. The idiomatic form is that syntax, so that the contract file states its own requirements. It must at least be designed by the end of this project.

An earlier draft had the author state a version number (`databaseVersion: 17`) and an optional connection list with a hidden default. It was dropped: the default put capabilities into the contract that the author never wrote, and the number read as the exact version the database runs.

### Signing succeeds only if the database's version provides what the contract requires

`db sign`, `db verify` and the signing `db migrate` does share one verification. The target reads the server's version and compares it with the table. Signing succeeds only if that version provides every `db.` capability the contract requires. A key no known version provides, such as a typo or a capability a later release added, is not provided either, and is refused the same way. No list of every key is kept anywhere.

The refusal is a list of findings, rendered by the framework, and the CLI prints it with no drift advice:

> Your contract requires database capabilities first available in PostgreSQL 17 (db.mergeReturning), but this database runs PostgreSQL 15.4. Either upgrade the database, or remove them from your contract's required capabilities.

> Your contract requires unrecognized database capabilities (db.someNewThing). They are not provided by any known PostgreSQL version. Remove them from your contract's required capabilities.

A database older than the table's first row is refused whatever the contract requires, as the version support policy says.

### The signature is the one check of the database

The runtime only compares the hashes in the contract with those in the database's contract signature. The client does not read the database's capabilities at connect time. A database changed after signing is found by `db verify`.

### The assembled stack is checked against the contract

The client checks the contract's `conn.` capabilities against what its driver and adapter declare, twice:

- **At compile time.** A stack that does not provide them fails to type-check where the client is created.
- **When the client's runtime is created,** on first use. The SQL runtime compares the keys in `contract.json` with what the adapter and driver it was given declare, and warns as it warns about a signature that does not match.

The runtime does not merge the stack's capabilities over the contract's. The contract's list is the list.

## Why this lands before GA

It is not purely additive. The runtime obeys the contract's list, the contract source gains a required list, and the stored field and its keys change, so profile hashes change and signed databases are signed again. After `8.0` each would need a major version.

## Settled

- **Versions at GA.** PostgreSQL's table covers 15 to 18. All four rows are equal today.
- **Other targets.** MySQL, MariaDB, SQLite and MongoDB follow the same design, checked against each target's code. They are at Early Access, so PostgreSQL comes first and is the only one GA waits for. Until each is rebuilt, MySQL, MariaDB and SQLite contracts take a fixed list from their adapter, and signing does not check it.
- **Decision records.** [ADR 335](../../docs/architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md) records the design. The earlier records on adapter capabilities are deleted or consolidated in slice 8.

## Open

- The syntax in the Prisma schema language for the list. It must be designed by the end of the project.
