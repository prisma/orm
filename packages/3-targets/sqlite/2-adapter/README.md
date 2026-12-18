# @internal/adapter-sqlite

SQLite adapter for Prisma 8.

## Package Classification

- **Domain**: targets
- **Layer**: adapters
- **Plane**: multi-plane (shared, runtime)

## Overview

The SQLite adapter implements the adapter SPI for SQLite databases. It provides AST-to-SQL lowering, codec definitions, and error mapping for SQLite-specific behavior. It also exports runtime-plane adapter descriptors for config wiring.

## Purpose

Provide the SQLite-specific adapter implementation and codecs. Enable SQLite dialect support in Prisma 8 through the adapter SPI.

## Responsibilities

- **Adapter Implementation**: Implement `Adapter` SPI for SQLite
  - Lower SQL ASTs to SQLite dialect SQL
  - Render JSON aggregation (`json_group_array`, `json_object`) and scalar subqueries
  - Declare no capabilities: the target declares what each SQLite version provides (see [Capabilities](#capabilities))
  - Read the contract signature via `readSignature(queryable)` on `AdapterProfile`
  - Map SQLite errors to `RuntimeError` envelope
- **Codec Definitions**: Define SQLite codecs for type conversion
  - Codecs for TEXT, INTEGER, REAL, BLOB, BOOLEAN (INTEGER 0/1), JSON (TEXT), BIGINT (INTEGER), and the date and time types, each stored as TEXT: an instant read as a `Date`, a `Temporal.Instant` or its text, a date and a time of day read as text or Temporal, and an ISO 8601 duration
  - Wire format to JavaScript type decoding
  - JavaScript type to wire format encoding
- **Codec Types**: Export TypeScript types for SQLite codecs
- **Column Types**: Export column type descriptors with `as const` literal `codecId` types for contract authoring
- **Descriptors**: Provide adapter descriptors declaring codec type imports; only the runtime descriptor has a capability list, and it is empty

**Non-goals:**
- Transport/pooling management (drivers)
- Query compilation (sql-query)
- Runtime execution (runtime)
- Control-plane introspection and migration (future milestone)

## Architecture

This package spans multiple planes:

- **Shared plane** (`src/core/**`): Core adapter implementation, codecs, and types that can be imported by both migration and runtime planes
- **Runtime plane** (`src/exports/runtime.ts`): Runtime-plane entry point that exports the runtime adapter descriptor

```mermaid
flowchart TD
    subgraph "Runtime"
        RT[Runtime]
        PLAN[Plan]
    end

    subgraph "SQLite Adapter"
        ADAPTER[Adapter]
        LOWERER[AST Lowering]
        CODECS[Codecs]
        CAPS[Capabilities]
    end

    subgraph "SQLite Driver"
        DRIVER[Driver]
        DB[(SQLite)]
    end

    subgraph "Descriptors"
        RUNTIME_DESC[Runtime Descriptor]
        CODECTYPES[Codec Types]
        COLTYPES[Column Types]
    end

    RT --> PLAN
    PLAN --> ADAPTER
    ADAPTER --> LOWERER
    ADAPTER --> CODECS
    ADAPTER --> CAPS
    ADAPTER --> DRIVER
    DRIVER --> DB
    RUNTIME_DESC --> RT
    CODECTYPES --> RT
    COLTYPES --> RT
    CODECS --> CODECTYPES
```

## Components

### Core (`src/core/`)

**Adapter (`adapter.ts`)**
- Main adapter implementation
- Lowers SQL ASTs to SQLite SQL with numbered `?N` parameters
- Renders joins (INNER, LEFT, RIGHT, FULL) with ON conditions
- Renders JSON aggregation (`json_group_array`, `json_object`) and scalar subqueries
- Renders DML operations (INSERT, UPDATE, DELETE) with RETURNING clauses
- Renders ON CONFLICT (DO NOTHING / DO UPDATE SET) for upserts
- Uses `CAST(expr AS type)` instead of Postgres `::type` syntax
- Declares no capabilities

**Codecs (`codecs.ts`)**
- SQLite codec definitions
- Type conversion between wire format and JavaScript
- SQL base codecs reused: `char`, `varchar`, `int`, `float`
- SQLite-specific codecs: `text`, `integer`, `real`, `blob`, `boolean` (0/1), `datetime` (ISO8601), the date and time codecs, `json` (TEXT), `bigint`

**SQL Utilities (`sql-utils.ts`)**
- Identifier quoting with double quotes
- String literal escaping with single-quote doubling
- Null byte rejection for SQL injection prevention

### Exports (`src/exports/`)

**Runtime Entry Point (`runtime.ts`)**
- Exports the runtime-plane adapter descriptor with codec registry

**Codec Types Export (`codec-types.ts`)**
- Exports TypeScript type definitions for SQLite codecs
- Used in `contract.d.ts` generation

**Column Types Export (`column-types.ts`)**
- Exports column descriptors for built-in types: `textColumn`, `integerNumberColumn`, `realColumn`, `blobColumn`, `datetimeColumn`, `datetimeTemporalColumn`, `datetimeStringColumn`, `dateStringColumn`, `dateTemporalColumn`, `timeStringColumn`, `timeTemporalColumn`, `durationStringColumn`, `plainJsonColumn`, `integerBigIntColumn`, `decimalStringColumn`, `integerBooleanColumn`, and ``rawColumn(sql`geometry`)`` for a column of any other type, its type written as a `sql` literal and used as given (ADR 273)
- Uses `as const` to preserve literal `codecId` types through the type system

**Types Export (`types.ts`)**
- Re-exports SQLite-specific types

## Related Subsystems

- **[Adapters & Targets](../../../../docs/architecture%20docs/subsystems/5.%20Adapters%20&%20Targets.md)**: Detailed adapter specification

## Related ADRs

- [ADR 005 -- Thin Core Fat Targets](../../../../docs/architecture%20docs/adrs/ADR%20005%20-%20Thin%20Core%20Fat%20Targets.md)
- [ADR 016 -- Adapter SPI for Lowering](../../../../docs/architecture%20docs/adrs/ADR%20016%20-%20Adapter%20SPI%20for%20Lowering.md)
- [ADR 030 -- Result decoding & codecs registry](../../../../docs/architecture%20docs/adrs/ADR%20030%20-%20Result%20decoding%20&%20codecs%20registry.md)
- [ADR 335 -- A contract lists the capabilities it requires](../../../../docs/architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)

## Custom codec descriptors

`createSqliteAdapter({ codecDescriptors })` accepts SQLite-target descriptors and appends them to the built-ins before constructing one structurally validated registry. Stack-based runtime and control construction consume the same descriptors from `types.codecTypes.codecDescriptors`. See the [target-owned SQL codec descriptor guide](../../../../docs/reference/codec-authoring-guide.md#target-owned-sql-codec-descriptors); do not inject separate generic and SQLite lookups.

## Capabilities

The adapter declares no capabilities (`src/core/capabilities.ts` is `[]`). The SQLite target says what each SQLite version provides, and the SQLite driver what its connection provides. SQLite 3.38 provides:

- **`db.jsonAgg`**: JSON aggregation, through `json_group_array()`.
- **`db.outerReferencesInDerivedTables`**: a derived table can refer to a column of the outer query.
- **`db.jsonAggWithoutTruncation`**: JSON aggregation never cuts its result short.
- **`db.returning`**: `RETURNING` clauses on insert, update and delete.
- **`db.insertOnConflictSkip`**: `createAll(rows, { onConflict: 'skip' })`.
- **`db.insertOnConflictWithoutTarget`**: the same option without `conflictOn`.
- **`db.insertOnConflictTarget`**: a conflict clause that names its columns.

The driver provides `conn.interactiveTransactions`, for `transaction()`. SQLite has no `db.lateral`, since it has no `LATERAL` join. SQLite added `FULL JOIN` and `RIGHT JOIN` in 3.39, so only the 3.39 list, `sqlite3_39`, has `db.fullJoin` and `db.rightJoin`; with `sqlite3_38` the SQL builder offers neither `outerFullJoin()` nor `outerRightJoin()`. No version's list has `db.enums`: it is not a capability key on any target, because nothing reads it, and SQLite has no native enum type anyway.

With `db.jsonAgg`, `db.outerReferencesInDerivedTables` and `db.jsonAggWithoutTruncation` all required, the ORM client loads includes with one query.

A version's list does not change within a major version of Prisma, and a test pins each list: a contract spreads the list, so a change would change every such contract's profile hash and every signed database would have to be signed again.

## JSON Aggregation

The renderer lowers JSON-aggregation AST nodes using SQLite's `json_group_array()` and `json_object()`:

- `json_group_array(json_object(...))` inside a scalar subquery aggregates a row set into a JSON array of objects
- The scalar subquery correlates against the outer row through its WHERE clause
- `COALESCE(..., '[]')` yields an empty array when the row set is empty

**Example SQL Output:**
```sql
SELECT "user"."id" AS "id",
  COALESCE((SELECT json_group_array(json_object('id', "post"."id", 'title', "post"."title"))
    FROM "post" WHERE "user"."id" = "post"."userId"), '[]') AS "posts"
FROM "user"
```

## DML Operations with RETURNING

The adapter supports RETURNING clauses for INSERT, UPDATE, and DELETE:

**Example SQL Output:**
```sql
-- INSERT with RETURNING
INSERT INTO "user" ("email") VALUES (?1) RETURNING "id", "email"

-- UPDATE with RETURNING
UPDATE "user" SET "email" = ?1 WHERE "user"."id" = ?2 RETURNING "id", "email"

-- DELETE with RETURNING
DELETE FROM "user" WHERE "user"."id" = ?1 RETURNING "id", "email"
```

Parameters are written as numbered placeholders (`?1`, `?2`, ...). The number is the parameter's position in the AST's first-encounter parameter order, the order the runtime encodes parameters in, so each value binds to its own placeholder wherever the SQL writes it, and a parameter written twice is bound once.

## Exports

- `./codec-types`: SQLite codec types (`CodecTypes`, `JsonValue`)
- `./column-types`: Column type descriptors (`textColumn`, `integerNumberColumn`, `realColumn`, `blobColumn`, the date and time columns such as `datetimeColumn` and `dateStringColumn`, `plainJsonColumn`, `integerBigIntColumn`, `decimalStringColumn`, `integerBooleanColumn`, `rawColumn`)
- `./types`: SQLite-specific types
- `./control`: Control-plane entry point (stubbed for future migration support)
- `./runtime`: Runtime-plane entry point (runtime adapter descriptor)
