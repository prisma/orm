# @internal/operations

Target-neutral operation registry for Prisma 8.

## Overview

This package provides a generic, target-neutral operation registry. It's part of the core ring and has no dependencies on target-specific packages.

## Responsibilities

- **Operation Registry**: Generic operation registry interface and implementation
  - `OperationRegistry<T>`: Generic interface for registering operations and keying them by name and codec, parameterized by entry type. `register(name, descriptor, contributorId)` records which package provides the operation; `settle(codecs)` resolves each operation to the codecs it applies to (an operation attached by traits to every given codec that carries them) and returns `SettledOperations<T>`. Two packages may each have an operation with one name for different codecs; `settle` refuses, with `CONTRACT.PACK_CONTRIBUTION_INVALID`, two that reach one codec, two for list fields, and an operation with no `self` beside another of its name.
  - `SettledOperations<T>`: `byCodecId` (for each codec, its operations by name) and `byName` (every operation with a name)
  - `OperationCodec`: What settling reads of a codec, its id and traits
  - `createOperationRegistry<T>()`: Factory function to create operation registries
  - `OperationEntry`: Base entry type with `self` and `impl`
  - `OperationDescriptor<T>`: Alias for the entry shape used at registration sites
  - `OperationDescriptors<T>`: `Readonly<Record<string, OperationDescriptor<T>>>` — the natural shape contributors return, where the record key IS the method name
  - `ParamSpec`: Describes an operation parameter (`codecId`, `nullable`), used for both arguments and return values

## Architecture

```mermaid
flowchart TD
    subgraph "Core Ring"
        OPS[@internal/operations]
    end

    subgraph "Targets Ring"
        SQL_OPS[@internal/sql-operations]
    end

    subgraph "Lanes Ring"
        REL_CORE[@internal/sql-relational-core]
    end

    subgraph "Runtime Ring"
        RT[@internal/runtime]
    end

    OPS --> SQL_OPS
    OPS --> REL_CORE
    OPS --> RT
```

## Usage

### Creating an Operation Registry

```typescript
import { createOperationRegistry, type OperationDescriptor } from '@internal/operations';

const registry = createOperationRegistry();

const descriptor: OperationDescriptor = {
  self: { codecId: 'pg/vector@1' },
  impl: () => ({ returnType: { codecId: 'pg/float8@1', nullable: false } }),
};

registry.register('cosineDistance', descriptor, 'pgvector');
const settled = registry.settle([{ codecId: 'pg/vector@1', traits: [] }]);
settled.byCodecId.get('pg/vector@1')?.get('cosineDistance'); // the descriptor
```

### Using a Custom Entry Type

```typescript
import { createOperationRegistry, type OperationEntry } from '@internal/operations';

interface MyEntry extends OperationEntry {
  readonly extra: string;
}

const registry = createOperationRegistry<MyEntry>();

registry.register(
  'myMethod',
  { self: { codecId: 'pg/int4@1' }, impl: () => undefined as never, extra: 'custom data' },
  'my-package',
);
```

## Package Location

This package is part of the **framework domain**, **core layer**, **shared plane**:
- **Domain**: framework (target-agnostic)
- **Layer**: core
- **Plane**: shared
- **Path**: `packages/1-framework/1-core/operations`

## Related Documentation

- [Package Layering](../../../../docs/architecture docs/Package-Layering.md)
- [ADR 140 - Package Layering & Target-Family Namespacing](../../../../docs/architecture docs/adrs/ADR 140 - Package Layering & Target-Family Namespacing.md)
