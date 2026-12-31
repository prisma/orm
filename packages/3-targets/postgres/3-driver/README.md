# @internal/driver-postgres

PostgreSQL driver for Prisma 8.

## Package Classification

- **Domain**: targets
- **Layer**: drivers
- **Plane**: multi-plane (migration, runtime)

## Overview

The PostgreSQL driver provides transport and connection management for PostgreSQL databases. It implements the `SqlDriver` interface for executing SQL statements, explaining queries, and managing connections.

In Prisma 8, "driver" refers to the Prisma 8 interface (not the underlying `pg` library). Drivers are transport-agnostic: they own pooling, connection management, and transport protocol (TCP, HTTP, etc.), but contain no dialect-specific logic. All dialect behavior lives in adapters. Instantiation is separate from connection; `create()` returns an unbound driver, `connect(binding)` binds at the boundary ([ADR 159](../../../../docs/architecture%20docs/adrs/ADR%20159%20-%20Driver%20Terminology%20and%20Lifecycle.md)).

This package spans multiple planes:

- **Migration plane** (`src/exports/control.ts`): Control plane entry point for driver descriptors
- **Runtime plane** (`src/exports/runtime.ts`): Runtime entry point for driver implementation

## Purpose

Provide PostgreSQL transport and connection management. Execute SQL statements and manage connections without dialect-specific logic.

## Responsibilities

- **Connection Management**: Acquire and release database connections
- **Statement Execution**: Execute SQL statements with parameters
- **Query Result Parser Policy**: Configure `pg` so runtime query rows expose every column as raw server text, because codecs own decoding; control-plane queries keep `pg` parsing except for array columns
- **Query Explanation**: Execute EXPLAIN queries for query analysis
- **Connection Pooling**: Manage connection pools (when applicable)
- **Transport Protocol**: Handle PostgreSQL protocol (TCP, HTTP, etc.)

**Non-goals:**

- Dialect-specific SQL lowering (adapters)
- Query compilation (sql-query)
- Runtime execution (runtime)

## Architecture

```mermaid
flowchart TD
    subgraph "Runtime"
        RT[Runtime]
        ADAPTER[Adapter]
    end

    subgraph "Postgres Driver"
        DRIVER[Driver]
        POOL[Connection Pool]
        CONN[Connection]
    end

    subgraph "PostgreSQL"
        PG[(PostgreSQL)]
    end

    RT --> ADAPTER
    ADAPTER --> DRIVER
    DRIVER --> POOL
    POOL --> CONN
    CONN --> PG
    PG --> CONN
    CONN --> DRIVER
    DRIVER --> RT
```

## Components

### Driver (`postgres-driver.ts`)

- Main driver implementation
- Implements `SqlDriver` interface
- Manages connections and executes statements
- Handles PostgreSQL protocol

### Row parser policy

The runtime requires a driver to return every row value as `string | Uint8Array | null`, where the string is the text the server prints for the type ([ADR 155](../../../../docs/architecture%20docs/adrs/ADR%20155%20-%20Driver%20Codec%20Boundary%20and%20Lowering%20Responsibilities.md)). Buffered, cursor, and named cursor `query` paths meet that requirement by passing `serverTextTypes` to `pg`. That policy returns raw server text for every type OID, so `pg` never parses a value. Rows from `query` carry the server's text output for every column, and that text is the wire value (ADR 030) every Postgres codec decodes: `t` for a `bool`, `\x0102` for a `bytea`, `NaN` for a `float8`, `1 day 02:03:04` for an `interval`, `{a,b}` for an array, and the JSON text for a `json` or `jsonb` value. A stored JSON string such as `"standard"` keeps its quotes until codec decoding. Direct driver `query` callers see the same server text strings. A reader that consumes `query` rows without a codec, such as the runtime contract signature check, must parse the text itself.

`explain` passes no `types` option, so its rows use the default `pg` parsing.

The control driver passes `controlTextTypes` instead. Control-plane queries read catalog rows without codecs, so that policy keeps `pg` parsing for scalar types and returns raw text only for the array OIDs that `pg-types` registers (`PG_TYPES_ARRAY_OIDS`), which the control plane parses itself.

The policies are scoped to each driver query; caller-owned clients and the global `pg` type parsers keep their defaults.

### Rows are taken out of pg's result

`client.query()` of `pg`, asked for a promise, can keep the result of a finished statement in memory until a full garbage collection ([why](../../../../docs/reference/freeing-query-memory.md)). So when `queryAll()`, `execute()`, `explain()`, or `query()` without a cursor has the result, the driver takes the rows out of it. The array with the rows itself is not changed. The results of a text with several statements keep their rows. Three rules keep this away from code that uses the results itself:

- **When somebody replaced `query`, the rows stay.** It makes no difference whether a function was set on the client or, as tracing tools do, on `Client.prototype`, or whether a subclass or a `Proxy` stands before the client. Such code may keep results and read them later. [How the driver tells](#how-the-driver-knows-that-only-pg-handles-a-result) is below.
- **A result that `pg` didn't make keeps its rows,** which the driver knows by `addRow`, a method of `pg`'s `Result` class. A stand-in for `pg` in a test may give one object for every statement. The results of `pg`'s native client have no such method either.
- **Otherwise, what stands in the place of the rows throws** `DRIVER.RESULT_ROWS_TAKEN` when somebody reads it, and doesn't look like an empty list. Only code that reaches a result past the methods of `pg` can get there, such as a listener on `client.connection` that keeps the result of the client's active query.

### How the driver knows that only pg handles a result

Code around `query` may read a row by column name, or change it, for example to mask a value. So the driver may ask for rows as arrays, and take rows out of a result, only when it is certain that no such code is there. If it were wrong about that, a mask would have no effect, and nobody would get an error. Otherwise it does what everybody does with `pg`, which costs more time.

It is certain when we have read the source of the 30 methods of `pg` through which a statement goes out and its rows come back: 8 of `Client`, and all of `Query` and `Result`. `emit`, to which `pg` gives each row, has to be the one of Node. [`known-pg-code.ts`](./src/known-pg-code.ts) lists them, with a hash of each source. It isn't certain, and the rows stay as `pg` gives them, when

- code wraps `query`, wherever it does so, as tracing tools do;
- a tool rewrote `pg` while it was loaded, as New Relic and Sentry do, or an application patched it;
- the version of `pg` is newer than those we have read;
- a bundler changed the code of `pg`. We test that esbuild with its default settings is recognised. Rolldown, which Vite 8 uses, minifiers and compilers to an older JavaScript are not. So leave `pg` out of the bundle, as an external package;
- the runtime doesn't show the source of functions, or a tool changed what it shows.

Large reads then need more CPU, and the rows of a finished statement stay in memory longer, both as in release 8.0.

**For a new version of `pg`,** the workflow [`pg-newest-nightly.yml`](../../../../.github/workflows/pg-newest-nightly.yml) fails if a method changed. Read the change, and add the new hash if the rows still go only to whoever called `query()`. Until a release has it, applications with that version of `pg` get rows the slower way.

The driver asks when it sends the statement, not earlier, because a method can be replaced while a statement waits for its turn. It doesn't see listeners on `client.connection`, a replaced member that `pg` marks as its own with `_` and that isn't on the list, such as `_connect`, an accessor on a prototype of `pg`, such as `callback` on `pg.Query.prototype`, or an `emit` that was replaced for all of Node before the driver was loaded.

### A statement is sent once

With one exception, which the last point below describes, the driver sends a caller's statement once, whatever goes wrong with it, because it cannot tell whether the server ran it ([ADR 337](../../../../docs/architecture%20docs/adrs/ADR%20337%20-%20A%20SQL%20driver%20does%20not%20resend%20a%20statement%20after%20its%20connection%20fails.md)).

- **A cursor that fails** passes its error to the caller. The driver does not try again without a cursor. A connection that is lost while the cursor is open fails the call in the same way, also when the caller stops early and the driver could not commit.
- **`query_timeout`**, an option of `pg`, does not stop the statement on the server. The caller gets `pg`'s error, `Query read timeout`, to which the driver adds the code `DRIVER.QUERY_TIMEOUT`, the cause and the next steps. Outside a transaction, a write that timed out may still be stored: wait until the server has finished it, and check, before you run it again. Without a cursor the caller gets the error when the time is over. With a cursor the caller gets it only once the server has finished the statement, and the time also runs while the caller works on the rows: a read that takes longer in all fails, and the rows not read yet are lost. To limit a statement on the server, set PostgreSQL's `statement_timeout`.
- **The start and the end of a transaction.** When the wait for one of them ends without an answer, or the server refuses the `ROLLBACK`, the server may still hold the transaction open. The driver sends nothing more for a caller on that connection, and never returns it to the pool. The table [below](#statements-the-driver-sends-that-the-user-did-not-write) lists each case.
- **The exception** is a prepared statement that the server lost, or whose plan it refuses after a schema change (SQLSTATE `26000` and `0A000`, [ADR 210](../../../../docs/architecture%20docs/adrs/ADR%20210%20-%20Prepared%20Statements%20-%20Author%20Surface%20and%20Driver%20SPI.md)). The driver prepares it again and sends it when the server refused the statement itself, or when it is one that can't commit anything before it fails, such as a `SELECT`. The same codes from inside a procedure or a `DO` block go to the caller, because it may have committed work before it failed. When the server logs parameters with its errors (`log_parameter_max_length_on_error`), the driver cannot tell the two apart for a `CALL` or a `DO`, nor for a statement that starts with a comment or a bracket. The caller then gets the error once after such a schema change, and the next call works.

### Liveness check of a pooled connection

A `pg.Pool` notices that an idle connection died only when it emits `error`, and a dead socket emits nothing until the process writes to it. The pool removes an idle connection for other reasons too, such as `idleTimeoutMillis`, but until one applies, a connection that died silently stays eligible for checkout. So after a paused process resumes, or after a NAT or load balancer drops a connection without telling the client, the pool can hand out the dead connection. The pooled driver checks it before it uses it.

- **When it runs.** On every connection the driver takes from a pool (a statement, a held connection, a transaction), unless the connection was last used less than one second ago by both the wall clock and the monotonic clock. If either clock says a second or more, or went backwards, the driver checks. A connection used within the last second, or one the pool has just opened, is used without a check, so a busy application pays nothing. The one exception is the eviction cutoff below: if a check that started after this connection's last use has failed, the connection is evicted without a check, however recently it was used.
- **What it sends.** One statement with a 5 second time limit on that statement alone. When the session settings are due on the connection, the session-settings statement is the check. Otherwise the driver sends an empty statement, which PostgreSQL answers with an empty result. The caller's own statements get no time limit.
- **What "dead" means.** The connection is alive only if the server answered, with a result or with a database error. A timeout, a connection error, or any other failure from the client library counts as dead. A database error on the session-settings statement is thrown to the caller, as it is without the check.
- **Eviction.** The driver destroys a dead connection's socket, so a peer that never answers cannot hold it open, and releases it to the pool with an error, which removes it. It then takes another connection. The time the failed check started becomes the pool's cutoff: a connection the driver saw last used before it is evicted on its next checkout without a check, because the pool hands out its most recently used connection first. A connection used after the cutoff is kept. A connection the driver has no record of, such as one the application used before it created the driver, is checked. After a failed check it is evicted without a check instead, when the pool is a `pg.Pool` or has emitted `connect` while the driver listened: such a pool gives every connection it opens since a record, so one without a record is older than the cutoff. The loop takes at most the pool's `max` plus one connections, or 11 when the pool has no `max`.
- **What `release` listeners see.** An application listening to its pool's `release` event sees a `SqlConnectionError` for each evicted connection: "evicted an idle pooled connection that failed its liveness check", or "last used before another connection from the same pool failed its liveness check".
- **Errors.** If the pool cannot open a new connection, the caller gets the connect error. If the loop reaches its limit, the caller gets the last failed check as a `SqlConnectionError`, or, when every connection it took was evicted for being older than another request's failed check, a `SqlConnectionError` that says so and that no statement was sent.
- **Cost of a misjudged check.** A check can time out on a healthy connection: behind a transaction-mode pooler such as PgBouncer that is out of server connections, the empty statement waits in the pooler's queue like any other; and when the process's event loop is blocked for more than 5 seconds, the time limit fires before the answer is read. The driver then evicts that connection and, on their next checkout, the older idle ones, which costs up to 5 seconds and reconnects, never a wrong result.

It does not cover:

- a connection that died silently and is used again within the second, which is not checked unless a clock moved backwards or an earlier failed check already evicts it. Its statement fails with `SqlConnectionError`, or waits with no limit if the peer never answers. The one second is a known limit, and is what keeps a busy application from paying for a check;
- a connection that dies between the check and the statement, or while a statement runs. That statement fails with `SqlConnectionError`, and the driver never sends it again ([ADR 337](../../../../docs/architecture%20docs/adrs/ADR%20337%20-%20A%20SQL%20driver%20does%20not%20resend%20a%20statement%20after%20its%20connection%20fails.md));
- the application's own `pool.query()` and `pool.connect()`, which do not pass through the driver;
- a connection the application holds with `acquireConnection()`, which is checked when it is taken, not later;
- a single `pg.Client` binding or the serverless entry, which have one connection and nothing to swap to.

There is no option to change the two numbers or to turn the check off.

### Statements the driver sends that the user did not write

The runtime driver sends these on its own account. The last column says what happens when the answer never comes, for example because `query_timeout` passes. `pg` may then not even have sent the statement: it drops one that times out while an earlier one still runs.

| Statement | When | Without an answer |
|---|---|---|
| `SELECT set_config(...)`, the session settings | On a connection from a pool or client that does not start with the settings the target declares. On a pool or client the application supplied, the settings stay on that connection afterwards, so the application's own queries on it see them ([ADR 159](../../../../docs/architecture%20docs/adrs/ADR%20159%20-%20Driver%20Terminology%20and%20Lifecycle.md)) | The caller gets the error. A pooled connection is closed. A direct client is kept, and the settings are sent again before its next use |
| An empty statement, or the session settings when they are due | The liveness check above | The connection is closed, and the caller gets another one |
| `BEGIN` before a cursor and `COMMIT` after it | Around a cursor outside a transaction, which keep the cursor's portal alive | The caller gets the error, and the connection is closed. After an unanswered `COMMIT`, a write may be stored |
| `BEGIN`, `COMMIT` and `ROLLBACK` | For `beginTransaction()`, `commit()` and `rollback()` | The caller gets the error, and the connection is closed when it is released. It takes no statement before that, not even a `rollback()` after an unanswered `commit()` |
| `ROLLBACK TO SAVEPOINT` | For the `rollback()` of a savepoint | The same, so that a later `COMMIT` cannot store what should have been undone |
| `SAVEPOINT` and `RELEASE SAVEPOINT` | For `savepoint()` and its `commit()` | The caller gets the error. The transaction around it stays open and is still the caller's to end |
| The messages that close a cursor | At the end of its rows, or when the caller stops early | The driver waits, without a time limit. When the connection is lost, the wait ends, and the caller gets the error. If the caller stopped early inside a transaction, the next call on it fails instead |
| `ROLLBACK` on a single `pg.Client` the application supplied | When the driver gives the client up while a transaction the driver began may be open on the server. It discards that transaction's uncommitted writes | The driver doesn't wait for it, and `pg` sends it before anything the application sends on the client later |

Where the table says that a connection is closed, a pooled one leaves its pool. A direct client cannot be replaced, so the driver closes instead: create a new client.

## Related Subsystems

- **[Adapters & Targets](../../../../docs/architecture%20docs/subsystems/5.%20Adapters%20&%20Targets.md)**: Driver specification

## Related ADRs

- [ADR 159 — Driver Terminology and Lifecycle](../../../../docs/architecture%20docs/adrs/ADR%20159%20-%20Driver%20Terminology%20and%20Lifecycle.md)
- [ADR 005 — Thin Core Fat Targets](../../../../docs/architecture%20docs/adrs/ADR%20005%20-%20Thin%20Core%20Fat%20Targets.md)
- [ADR 016 — Adapter SPI for Lowering](../../../../docs/architecture%20docs/adrs/ADR%20016%20-%20Adapter%20SPI%20for%20Lowering.md)
- [ADR 251 — Target-owned Postgres list framing](../../../../docs/architecture%20docs/adrs/ADR%20251%20-%20Target-owned%20Postgres%20list%20framing.md)
- [ADR 337 — A SQL driver does not resend a statement after its connection fails](../../../../docs/architecture%20docs/adrs/ADR%20337%20-%20A%20SQL%20driver%20does%20not%20resend%20a%20statement%20after%20its%20connection%20fails.md)

## Usage

Use the descriptor + connect lifecycle:

```typescript
import postgresDriver from '@internal/driver-postgres/runtime';

const driver = postgresDriver.create({ cursor: { batchSize: 100 } });
await driver.connect({ kind: 'url', url: process.env.DATABASE_URL });
// driver is now bound; use acquireConnection, query, execute, etc.
```

Binding variants:

- `{ kind: 'url', url }`: Driver creates a Pool from the connection string and ends it on `close()`
- `{ kind: 'pgPool', pool, ownedByDriver }`: Use an existing pg Pool
- `{ kind: 'pgClient', client, ownedByDriver }`: Use an existing pg Client (direct connection)

`ownedByDriver` says whether the driver ends the pool or client on `close()`. With `false` (a pool or client the caller supplied) the driver never ends it. A client that has not started connecting is connected on first use, whoever owns it; pg has no public flag for this, so the driver reads pg's `_connected`, `_connecting`, `_ending` and `_queryable` fields, and treats a client that is ending or no longer queryable as lost. A client whose connect failed or whose connection dropped cannot be reused: the driver rejects every later use.

When a direct driver gives up a supplied client (for example after a failed rollback), it marks the client unusable, sends a `ROLLBACK` for any transaction it opened on it, and never ends it. Binding that client again fails: create a new client.

The driver ensures the session settings the stack's target declares on every connection it uses; the PostgreSQL target declares `DateStyle=ISO`, which every date and time codec that reads a date or timestamp needs. It also changes how the application's own raw SQL prints dates on those connections. The target declares only settings a connection pooler accepts at connection start; it does not declare `lc_monetary`, which the `money` codec needs to be `C` and the database must provide. A pool or client made by `createPgPool` or `createPgClient`, as a `url` binding's pool is, starts each session with the settings as startup options, after any `options` the URL or `PGOPTIONS` gives, and reads its connection string, `PGOPTIONS` and certificate files when it opens each connection, as pg does. A `password` given in the config next to `connectionString`, a string or a function, is kept when the url has no password; pg reads an empty password from such a url, and that empty password does not replace the one given. A url that has a password still sets it. On any other pool or client, the driver sets the settings with one statement on each connection before first use, and again after a connection from `acquireConnection()` is released.

With `cursor: { disabled: true }`, `queryAll()` answers with the whole result: the column names, and the rows, either all as lists of values or all as objects. It asks `pg` for lists when [only `pg` handles the result](#how-the-driver-knows-that-only-pg-handles-a-result). A client with `pg`'s option `binary` is the exception, because `pg` gives its values in another form in lists. From any other client, such as pg-mem's, a stand-in in a test or one whose `query` somebody replaced, the rows are objects, as from `query()`. The keys of each row count then, and the column names may be missing, as from pg-mem. The SQL runtime uses it for the queries of a client. When the driver uses a cursor, which it does unless `disabled` is set, `queryAll()` returns `undefined` and the runtime uses `query()`.

With `cursor: { disabled: true }`, driver-level pool queries return their connection after fetching, before yielding buffered rows for decoding or consumption. Cursor streams retain the connection until completion or iterator cleanup. The end of a transaction or savepoint is the exception: `commit()` and `rollback()` close the cursors in it that callers are still reading, after the rows that are on their way. A later read rejects with `RUNTIME.TRANSACTION_CLOSED`, unless the end of the result had arrived. When the last batch is full, the end comes only with the next one. A query sent on the driver itself is in no transaction, so on a single client the end of a transaction waits for it. Queries on caller-owned connections and transactions never release the caller's lease.

## Exports

- `./runtime`: Runtime entry point for driver implementation
  - Default: `postgresRuntimeDriverDescriptor` — use `create()` for unbound driver, then `connect(binding)`
  - `createPgPool(config, sessionSettings)` and `createPgClient(config, sessionSettings)`: a pg pool or client whose sessions start with the session settings
  - Types: `PostgresBinding`, `PostgresDriverCreateOptions`, `QueryResult`
- `./control`: Control plane entry point for driver descriptors
  - Default export: `DriverDescriptor` for use in `prisma.config.ts`. Its `create(connection)` takes a url, or `{ url, password }`, and gives `password` to the `pg` client next to the url
  - Types: `PostgresControlConnection`, `PostgresPassword`
