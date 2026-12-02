# @internal/driver-sqlite

SQLite driver for Prisma 8.

## Package Classification

- **Domain**: targets
- **Layer**: drivers
- **Plane**: multi-plane (migration, runtime)

## Overview

The SQLite driver provides transport and connection management for SQLite databases using Node.js built-in `node:sqlite` module (`DatabaseSync`). It implements the `SqlDriver` interface for executing SQL statements, explaining queries, and managing connections.

In Prisma 8, "driver" refers to the Prisma 8 interface (not the underlying `node:sqlite` API). Drivers own connection management and transport, but contain no dialect-specific logic. All dialect behavior lives in adapters. Instantiation is separate from connection; `create()` returns an unbound driver, `connect(binding)` binds at the boundary ([ADR 159](../../../../docs/architecture%20docs/adrs/ADR%20159%20-%20Driver%20Terminology%20and%20Lifecycle.md)).

This package spans multiple planes:
- **Migration plane** (`src/exports/control.ts`): Control plane entry point for driver descriptors
- **Runtime plane** (`src/exports/runtime.ts`): Runtime entry point for driver implementation

## Purpose

Provide SQLite transport and connection management. Execute SQL statements and manage connections without dialect-specific logic.

## Responsibilities

- **Connection Management**: Acquire and release database connections via `node:sqlite` `DatabaseSync`
- **Statement Execution**: Execute SQL statements with positional `?` parameters
- **Write Results**: `execute()` reports `affectedRows` from `run().changes`. When `changes` is 1 it also reports `insertId`, `lastInsertRowid` as decimal text. That names the inserted row only after a one-row insert: after a one-row `UPDATE` or `DELETE` it is left over from the connection's last insert and means nothing
- **Exact Integers**: Every statement reads integers with `setReadBigInts(true)`. A row hands an integer within ±(2^53 − 1) over as a `number` and one outside it as the exact `bigint`, for its codec to read or refuse, in `query()`, `explain()` and the control driver's `query()` alike. `insertId` is exact at any size
- **Statement Release**: When a read stops part-way, because reading a row raises an error or the reader stops early, `query()` resets its statement, so no read lock stays behind. A statement that SQLite itself fails on is reset by SQLite
- **Query Explanation**: Execute `EXPLAIN QUERY PLAN` queries for query analysis
- **Persistent Connection**: Top-level `execute()`/`query()`/`explain()` reuse a persistent connection opened at `connect()` time
- **Connection Reuse**: `acquireConnection()` hands out the idle connection released by the previous scope when one is available, and opens a fresh `DatabaseSync` otherwise, so concurrent transactions never share a session. `release()` returns a clean connection to the driver's idle slot; a connection released with an open transaction, an unfinished read, a failed `COMMIT`/`ROLLBACK`, foreign-key enforcement disabled, or temporary schema objects is closed instead. `destroy()` always closes and evicts. `close()` closes the idle slot beside the persistent connection
- **Statement Reuse**: Every connection keeps its own cache of compiled statements keyed by SQL text, so repeated SQL skips `db.prepare`'s compile step across transactions. A statement with an unfinished read is not shared; a second concurrent reader of the same SQL compiles its own
- **Transaction Support**: `BEGIN`/`COMMIT`/`ROLLBACK` via `SqliteTransactionImpl`
- **PRAGMA Configuration**: Enables `PRAGMA foreign_keys = ON` and `PRAGMA busy_timeout = 5000` on every opened connection
- **Error Normalization**: Maps SQLite extended error codes to SQL state codes (23505 unique, 23503 FK, 23502 NOT NULL) and distinguishes transient (BUSY/LOCKED) from permanent errors

**Non-goals:**
- Dialect-specific SQL lowering (adapters)
- Query compilation (sql-query)
- Runtime execution orchestration (sql-runtime)

## Architecture

```mermaid
flowchart TD
    subgraph "Runtime"
        RT[Runtime]
        ADAPTER[Adapter]
    end

    subgraph "SQLite Driver"
        DRIVER[Driver]
        CONN[Persistent Connection]
        IDLE[Idle Connection]
    end

    subgraph "SQLite"
        DB[(SQLite File / :memory:)]
    end

    RT --> ADAPTER
    ADAPTER --> DRIVER
    DRIVER --> CONN
    DRIVER --> IDLE
    CONN --> DB
    IDLE --> DB
    DB --> DRIVER
    DRIVER --> RT
```

## Components

### Driver (`sqlite-driver.ts`)
- `SqliteBoundDriver`: main driver implementation wrapping `DatabaseSync`, holding the idle connection slot
- `SqliteConnectionImpl`: connection wrapper with `execute()`, `query()`, `explain()`, `beginTransaction()`; `release()` returns it to the idle slot, `destroy()` closes it
- `SqliteTransactionImpl`: transaction wrapper adding `commit()` and `rollback()`
- `createBoundDriverFromBinding()`: factory that creates and immediately connects a driver

### Statement cache (`statement-cache.ts`)
- `SqliteStatementCache`: per-connection cache of compiled `StatementSync` objects keyed by SQL text (least-recently-used, 256 entries); refuses to share a statement with an unfinished read

### Error Normalization (`normalize-error.ts`)
- Maps SQLite extended `errcode` to structured `SqlQueryError` / `SqlConnectionError`
- Handles constraint types individually (UNIQUE, FK, NOT NULL, CHECK)

## Related Subsystems

- **[Adapters & Targets](../../../../docs/architecture%20docs/subsystems/5.%20Adapters%20&%20Targets.md)**: Driver specification

## Related ADRs

- [ADR 159 -- Driver Terminology and Lifecycle](../../../../docs/architecture%20docs/adrs/ADR%20159%20-%20Driver%20Terminology%20and%20Lifecycle.md)
- [ADR 005 -- Thin Core Fat Targets](../../../../docs/architecture%20docs/adrs/ADR%20005%20-%20Thin%20Core%20Fat%20Targets.md)
- [ADR 016 -- Adapter SPI for Lowering](../../../../docs/architecture%20docs/adrs/ADR%20016%20-%20Adapter%20SPI%20for%20Lowering.md)

## Usage

Use the descriptor + connect lifecycle:

```typescript
import sqliteDriver from '@internal/driver-sqlite/runtime';

const driver = sqliteDriver.create();
await driver.connect({ kind: 'path', path: ':memory:' });
// driver is now bound; use acquireConnection, query, execute, etc.
```

Binding:
- `{ kind: 'path', path: ':memory:' }`: In-memory database
- `{ kind: 'path', path: './data.db' }`: File-based database

## Exports

- `./runtime`: Runtime entry point for driver implementation
  - Default: `sqliteRuntimeDriverDescriptor` -- use `create()` for unbound driver, then `connect(binding)`
  - Types: `SqliteBinding`, `SqliteRuntimeDriver`
- `./control`: Control plane entry point for driver descriptors
  - Default: `ControlDriverDescriptor` for use in CLI config
  - `SqliteControlDriver` class for direct control-plane usage
