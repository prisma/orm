# @internal/sql-relational-core

Schema and column builders, operation attachment, and AST types for Prisma 8.

## Package Classification

- **Domain**: sql
- **Layer**: lanes
- **Plane**: runtime

## Overview

The relational core package provides the foundational primitives for building relational SQL queries. It includes table/column builders, parameter helpers, operation attachment logic, and type definitions that are shared across SQL query lanes (DSL, ORM, Raw).

This package is part of the SQL lanes layer and provides the relational primitives that both the SQL DSL and ORM builder depend on.

## Purpose

Provide shared relational primitives (schema builders, column builders, parameter helpers, operations registry) that can be consumed by multiple SQL query lanes without code duplication.

## Responsibilities

- **Schema Builder**: Creates typed table and column builders from contracts
- **Column Builders**: Provides column accessors with operation methods attached based on column typeId
- **Parameter Helpers**: Creates parameter placeholders for query building
- **Operations Registry**: Attaches registered operations as methods on column builders
- **Execution Context Types**: Defines the context shape used by query lanes
- **Type Definitions**: Defines TypeScript types for column builders, operations, and projections
- **Codec Registry Types**: Defines codec interfaces and base SQL codec definitions

**Non-goals:**
- Query DSL construction (sql-lane)
- ORM lowering (orm-lane)
- Raw SQL handling (sql-lane)
- Execution or runtime behavior (runtime)

## Architecture

```mermaid
flowchart TD
    subgraph "Relational Core"
        SCHEMA[Schema Builder]
        COL[Column Builders]
        PARAM[Parameter Helpers]
        OPS[Operations Registry]
        TYPES[Type Definitions]
        AST[AST Types]
    end

    subgraph "Consumers"
        SQL[SQL Lane]
        ORM[ORM Lane]
    end

    SCHEMA --> SQL
    SCHEMA --> ORM
    COL --> SQL
    COL --> ORM
    PARAM --> SQL
    PARAM --> ORM
    OPS --> SQL
    OPS --> ORM
    TYPES --> SQL
    TYPES --> ORM
    AST --> SQL
    AST --> ORM
```

## Transaction start SPI

`SqlTransactionOptions` carries only `{ readonly isolationLevel?: string | undefined }` to `SqlConnection.beginTransaction(options?)`. Callers resolve policy before invoking the driver; target validators and drivers decide supported levels and SQL. An omitted level preserves database/session defaults. The ORM adds a field under `Symbol.for('@prisma/begin-with-first-statement')` for the transactions it opens itself, so a driver may send their `BEGIN` together with the first statement; a driver that does not know the field ignores it. Otherwise drivers do not distinguish ORM-owned transactions from callback or manual transactions. See [ownership and forwarding requirements](../../5-runtime/README.md#resolved-transaction-options).

## Components

### Schema Builder (`schema.ts`)
- Creates a schema handle with typed table builders
- Builds column builders with operation methods attached
- Provides proxy access for convenience (e.g., `tables.user.id` in addition to `tables.user.columns.id`)

### Column Builders (`types.ts`)
- Defines `ColumnBuilder` type with operation methods based on column typeId
- Provides type inference for JavaScript types from codec types
- Supports operation chaining when operations return typeIds

### Parameter Helpers (`param.ts`)
- Creates parameter placeholders for query building
- Validates parameter names

### Operations Registry (`operations-registry.ts`)
- Attaches registered operations as methods on `ColumnBuilder` instances
- Dynamically exposes operations based on column `typeId` and contract capabilities
- Handles operation chaining when operations return typeIds

### Plan Helpers (`plan.ts`)
- Defines `SqlQueryPlan<Row>` interface for SQL query plans produced by lanes before lowering
- Per [ADR 212](../../../../docs/architecture%20docs/adrs/ADR%20212%20-%20AST-bound%20codec%20resolution.md), codec identity travels on `ParamRef.codec` (parameters) and `ProjectionItem.codec` (output) as a `CodecRef` on the AST itself, not on plan-level descriptor lists. See [DEVELOPING.md](DEVELOPING.md) for the `CodecRef` invariant.

### Codec authoring (class form)

SQL codec authors extend `SyncCodecImpl` when the codec never waits, or the framework `CodecImpl` base when it does (and pair the codec with a `CodecDescriptorImpl` registration) per [ADR 208 — Higher-order codecs for parameterized types](../../../../docs/architecture%20docs/adrs/ADR%20208%20-%20Higher-order%20codecs%20for%20parameterized%20types.md). Each codec class declares `toWire`, `fromWire` (`toWireSync` and `fromWireSync` on `SyncCodecImpl`), `toDataTypeValue`, and `fromDataTypeValue`, and passes its descriptor, its data type and the column's parameters to the base class ([ADR 254](../../../../docs/architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md#codecs)). `fromWire` reads both an ordinary row and an include's JSON payload, because each column's JSON projection writes the value a row of it carries. The data type reads every stored value, so `fromDataTypeValue` only converts it, and `toDataTypeValue` builds its result with `this.dataTypeValueOf(json)`. The DDL renderers read and write a literal default with `encodeLiteralDefault` (`src/ast/ddl-default.ts`), `fromDataTypeValue` then `toWire`, and each element of a list default with `encodeListLiteralDefault`; both report a value the column's codec refuses as `CONTRACT.DEFAULT_INVALID`, naming the column.

- Query-time methods (`toWire` / `fromWire`) are typed as `Promise<…>`-returning on every codec. `SyncCodecImpl` derives them from `toWireSync` / `fromWireSync`, which the runtime calls directly, without a promise, except for the elements of a list ([ADR 362](../../../../docs/architecture%20docs/adrs/ADR%20362%20-%20A%20SQL%20codec%20that%20never%20waits%20is%20used%20without%20a%20promise.md)). An override of `toWire` or `fromWire` in a subclass is always called.
- Build-time methods (`toDataTypeValue` / `fromDataTypeValue` / `renderOutputType?`) stay synchronous so contract validation and client construction stay synchronous.
- All four must be implemented — there is no identity-default fallback.

```ts
// Non-parameterized codec (P = void) — see packages/3-targets/postgres/1-target/src/core/codecs.ts
// for the production form.
import type { CodecInstanceContext, DataTypeValue } from '@internal/framework-components/codec';
import { SyncCodecImpl } from '@internal/sql-relational-core/ast';
import { PostgresCodecDescriptor } from '@internal/target-postgres/codec-descriptor';
import { pgText } from '@internal/target-postgres/data-types';

class PgTextCodec extends SyncCodecImpl<'pg/text@1', readonly ['equality'], string, string> {
  toWireSync(v: string) { return v; }
  fromWireSync(w: string) { return w; }
  fromDataTypeValue(value: DataTypeValue<string>) { return value.value; }
  toDataTypeValue(input: string) { return this.dataTypeValueOf(input); }
}

class PgTextDescriptor extends PostgresCodecDescriptor<void> {
  override readonly dataType = pgText.id;
  override readonly jsonType = 'string' as const;
  override readonly codecId = 'pg/text@1';
  override readonly traits = ['equality'] as const;
  override readonly paramsSchema = undefined;
  override factory() { return (_ctx: CodecInstanceContext) => new PgTextCodec(this, pgText); }
  // jsonProjection follows
}
```

#### Codec call context (`ctx`)

Codecs receive a second `ctx` options argument; you may ignore it. The runtime allocates one `SqlCodecCallContext` per `runtime.query(plan, { signal })` or `runtime.execute(plan, { signal })` call and passes it to every codec as a non-optional argument, with `column` added where it reads a cell of a single column — when no `signal` is supplied the runtime still threads an empty `{}`, never `undefined`. The internal `Codec` interface declares the parameter as required (`toWire(value, ctx: SqlCodecCallContext)` / `fromWire(wire, ctx: SqlCodecCallContext)`); single-arg method bodies continue to compile via TypeScript's bivariance for trailing parameters, so codec ergonomics are unchanged.

- **`ctx.signal`** — the same `AbortSignal` reference at every codec call in one query or execute operation. Forward it to network SDKs so aborted queries stop talking to the underlying service.
- **`ctx.column`** (`fromWire` only) — `{ table, name }` for cells the runtime can resolve to a single column ref; `undefined` for aggregate aliases, computed projections, and other unresolvable cells. In `toWire`, `ctx.column` is always `undefined` (write-time column enrichment is the middleware's domain).

```ts
// Forward ctx.signal to a network call so aborted queries stop the SDK.
// `CodecImpl` comes from '@internal/framework-components/codec'.
class PgKmsSecretCodec extends CodecImpl<'pg/kms-secret@1', readonly [], string, string> {
  override async toWire(v: string, ctx: SqlCodecCallContext): Promise<string> {
    return kms.encrypt({ plaintext: v }, { signal: ctx.signal });
  }
  override async fromWire(w: string, ctx: SqlCodecCallContext): Promise<string> {
    return kms.decrypt({ ciphertext: w }, { signal: ctx.signal });
  }
  fromDataTypeValue(value: DataTypeValue<string>) { return value.value; }
  toDataTypeValue(input: string) { return this.dataTypeValueOf(input); }
}
```

Codec bodies that ignore `ctx.signal` complete in the background (cooperative cancellation); aborts still surface to the caller as `RUNTIME.ABORTED` with `details.phase ∈ { 'encode', 'decode', 'stream' }`.

See [ADR 204 — Single-Path Async Codec Runtime](../../../../docs/architecture%20docs/adrs/ADR%20204%20-%20Single-Path%20Async%20Codec%20Runtime.md) and [ADR 207 — Codec call context: per-query `AbortSignal` and column metadata](../../../../docs/architecture%20docs/adrs/ADR%20207%20-%20Codec%20call%20context%20per-query%20AbortSignal%20and%20column%20metadata.md).

### AST Surface (`ast/*` via `exports/ast.ts`)
- Query roots: `SelectAst`, `InsertAst`, `UpdateAst`, `DeleteAst`
- Expressions: `ColumnRef`, `ParamRef`, `LiteralExpr`, `OperationExpr`, `ListExpression`
- Predicates: `BinaryExpr` (ops: `eq`, `neq`, `gt`, `lt`, `gte`, `lte`, `like`, `ilike`, `in`, `notIn`), `AndExpr`, `OrExpr`, `ExistsExpr`, `NullCheckExpr`
- Lane-agnostic filter interop: `WhereArg` and `ToWhereExpr` for passing filter payloads without lane-specific types
- Joins: `JoinAst`, `JoinOnExpr` (eqCol or WhereExpr)
- Inserts: `InsertAst.rows` is row-based and uses `InsertValue` cells (`ColumnRef`, `ParamRef`, or the insert-only `DefaultValueExpr` sentinel for SQL `DEFAULT`) for batched inserts
- `DeleteAst.where` and `UpdateAst.where` are optional; without one the statement has no `WHERE`

### Functions and index references (`exports/functions.ts`, `exports/index-reference.ts`)
- `createFunctions` builds the `fns` surface both query lanes hand to their callbacks: the built-in functions (`eq`, `and`, `or`, `in`, `exists`, `raw`, …) and every registered query operation. `Functions<QC>` types it from a context's codec types and query operation types.
- `createIndexReferences` builds a table's index references, keyed by authored name, with columns supplied by the lane so they are bound to the table reference the query uses. `TableIndexReferences<Table>` types them from the contract's storage table. A name more than one index shares throws `ORM.ARGUMENT_INVALID` when read.

### Query operations (`exports/query-operations.ts`)
- `NumericOperationEntry<CT, ResultCodecIds>` is the type of a target's numeric operation, such as `add` or `divide`. Each SQL target declares its own beside its other query operations; MariaDB uses MySQL's. Its `impl` takes a first argument whose codec id is a key of `ResultCodecIds`, and a second argument of the same codec id, either an expression or a plain value. The result's codec id is the one `ResultCodecIds` maps the first argument's codec id to, and the result is nullable when either argument is. Without `ResultCodecIds`, the entry accepts every numeric codec of `CT` and keeps it, as `add` does; `SameCodecIds<CodecId>` keeps the codec for a narrower set. `numericOperationEntry(node, resultCodecId?)` builds the entry, of type `NumericOperationEntry<CT, ResultCodecIds>`. `node` receives the AST of both arguments, with a plain second argument already bound as a parameter of the first argument's codec, and returns the node the adapter renders, such as `new BinaryExpr('add', self, other)`; a target that needs a cast builds it there. `resultCodecId` maps the first argument's codec id to the result's.

### Type Definitions (`types.ts`)
- Defines TypeScript types for column builders, operations, projections
- Provides type inference utilities for extracting JavaScript types from codec types (e.g., `ExtractJsTypeFromColumnBuilder`)
- Defines projection row inference types
- Defines `AnyColumnBuilder` helper type for accepting column builders with any operation types

## Package Structure

This package follows the standard `exports/` directory pattern:

- `src/exports/schema.ts` - Re-exports schema builder
- `src/exports/param.ts` - Re-exports parameter helpers
- `src/exports/types.ts` - Re-exports type definitions
- `src/exports/operations-registry.ts` - Re-exports operations registry
- `src/exports/plan.ts` - Re-exports plan types and helpers
- `src/exports/ast.ts` - Re-exports SQL AST types
- `src/exports/expression.ts` - Re-exports expression types and helpers, and `ExpressionImpl`
- `src/exports/functions.ts` - Re-exports the function surface
- `src/exports/query-operations.ts` - Re-exports the types a target declares its numeric operations with, and the factory of their run-time entries
- `src/exports/index-reference.ts` - Re-exports index reference types and construction
- `src/index.ts` - Main entry point that re-exports from `exports/`

This enables subpath imports like `@internal/sql-relational-core/schema`, `@internal/sql-relational-core/param`, `@internal/sql-relational-core/plan`, etc.

## Related Subsystems

- **[Query Lanes](../../../../docs/architecture%20docs/subsystems/3.%20Query%20Lanes.md)**: Detailed subsystem specification
- **[Runtime & Middleware Framework](../../../../docs/architecture%20docs/subsystems/4.%20Runtime%20&%20Middleware%20Framework.md)**: Plan execution

## Related ADRs

- [ADR 140 - Package Layering & Target-Family Namespacing](../../../../docs/architecture%20docs/adrs/ADR%20140%20-%20Package%20Layering%20&%20Target-Family%20Namespacing.md)
- [ADR 278 - Each database's packages live in one folder](../../../../docs/architecture%20docs/adrs/ADR%20278%20-%20Each%20database's%20packages%20live%20in%20one%20folder.md)
- [ADR 005 - Thin Core, Fat Targets](../../../../docs/architecture%20docs/adrs/ADR%20005%20-%20Thin%20Core%20Fat%20Targets.md)
