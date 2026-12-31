# @internal/sql-operations

SQL-specific operation types and registry for Prisma 8.

## Package Classification

- **Domain**: sql
- **Layer**: core
- **Plane**: shared

## Overview

This package provides SQL-specific operation types that extend the generic `OperationRegistry` from `@internal/operations` with SQL lowering specs. It lives in the shared plane to allow both migration-plane (emitter/CLI) and runtime-plane (lanes/runtime) packages to import operation types without violating plane boundaries. The package contains only types and pure helpers (no pack I/O, no manifest assembly); manifest assembly is handled by the CLI/tooling layer.

## Responsibilities

- **SQL Operation Types**: SQL-specific operation entry and descriptor types
  - `SqlOperationEntry`: Extends `OperationEntry` with a `lowering` field (`SqlLoweringSpec`)
  - `SqlOperationDescriptor`: Alias for `SqlOperationEntry` used at registration sites
  - `SqlOperationDescriptors`: `Readonly<Record<string, SqlOperationDescriptor>>` — the keyed-record shape target/adapter/extension `queryOperations()` factories return
  - `SqlLoweringSpec`: SQL-specific lowering specification (`targetFamily`, `strategy`, `template`)
  - `SqlOperationRegistry`: The SQL registry: `register(name, descriptor, contributedBy)` and `settle(codecs, targetId)`
  - `SqlQueryOperations`: The settled operations of a composed stack, keyed by name and codec, with `fnsFallback`, the operations under each name that no later release of ours added: every third-party extension's, and those the extensions this repository releases have in 8.0 (ADR 342); `ExecutionContext.queryOperations` has this type

- **Registry Factory**: Typed factory for creating SQL operation registries
  - `createSqlOperationRegistry()`: Creates a `SqlOperationRegistry`. Beyond the framework's refusal of two packages on one codec, it refuses, from any package, the target included, a name in `objectMemberNames` or a built-in function, field-member or aggregate name; from an extension only, a name of its target's 8.0 query operations; two operations of one name for list fields, and an operation without `self` beside another of its name, since `fns.<name>` has no codec to choose by among them. The SQL stack settles through `settleSqlQueryOperations` in `@internal/sql-operations/query-operation-settlement`, which start-up and `contract emit` both call
  - `objectMemberNames`: Every `Object.prototype` name and `then`, which no query operation and no aggregate operation may take
  - `reservedQueryOperationNames`: The names of the built-in `fns` functions, ORM field members, and SQL target aggregates and query operations in 8.0. No package's operation may take a built-in function, field-member or aggregate name; the targets' 8.0 query operation names are refused only to extensions, so a target keeps its own. A name of these kinds added after 8.0.0 does not join it; an operation with its name wins over it (ADR 342)

The package root exports the types `SqlLoweringSpec`, `SqlOperationEntry`, `SqlOperationDescriptors` and `SqlQueryOperations`. `objectMemberNames` is on `@internal/sql-operations/family-wiring`, for the SQL family's own packages, and `createSqlOperationRegistry` on `@internal/sql-operations/test`, for tests; the other names live in the package's modules and are not exported.

## Architecture

```mermaid
flowchart TD
    subgraph "Core Ring (Shared Plane)"
        OPS[@internal/operations]
        SQL_OPS[@internal/sql-operations]
    end

    subgraph "Tooling Ring (Migration Plane)"
        CLI[@internal/cli]
    end

    subgraph "Lanes Ring (Runtime Plane)"
        REL_CORE[@internal/sql-relational-core]
    end

    subgraph "Runtime Ring (Runtime Plane)"
        SQL_RUNTIME[@internal/sql-runtime]
    end

    OPS --> SQL_OPS
    CLI --> SQL_OPS
    SQL_OPS --> REL_CORE
    SQL_OPS --> SQL_RUNTIME
```

## Usage

### Creating and Using SQL Operation Registries

```typescript
import { createSqlOperationRegistry } from '@internal/sql-operations/test';
import type { SqlOperationDescriptors } from '@internal/sql-operations';

const registry = createSqlOperationRegistry();

const descriptor: SqlOperationDescriptors[string] = {
  self: { codecId: 'pg/vector@1' },
  impl: () => ({ returnType: { codecId: 'pg/float8@1', nullable: false } }),
};

registry.register('cosineDistance', descriptor, 'pgvector');

const settled = registry.settle([{ codecId: 'pg/vector@1', traits: [] }], 'postgres');
settled.byCodecId.get('pg/vector@1')?.get('cosineDistance'); // the descriptor
settled.fnsFallback.get('cosineDistance'); // [descriptor]: pgvector has cosineDistance in 8.0
```

### Assembling Operations from Extension Packs (CLI/Tooling)

For tooling code that works with extension packs, manifest assembly happens in the CLI layer. See `@internal/cli` for pack assembly utilities.

## Related Documentation

- [Package Layering](../../../../docs/architecture%20docs/Package-Layering.md)
- [ADR 140 - Package Layering & Target-Family Namespacing](../../../../docs/architecture%20docs/adrs/ADR%20140%20-%20Package%20Layering%20&%20Target-Family%20Namespacing.md)
