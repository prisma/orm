---
changes:
  - id: query-operations-by-codec
    summary: |
      The query operation registry keeps each operation by its name and the codec it applies to. `OperationRegistry.register(name, descriptor, contributedBy)` takes the id of the package that provides the operation, and `settle(codecs)` replaces `entries()`, returning `SettledOperations` with `byCodecId` and `byName`. `ExecutionContext.queryOperations` is a `SqlQueryOperations` (those settled operations, plus `fromExtensions`), and `createFunctions` and `createAggregateFunctions` take one. An emitted `contract.d.ts` joins the packages' query operations with `|`. New refusals with `CONTRACT.PACK_CONTRIBUTION_INVALID`: an operation named like a built-in function, field method or 8.0 target aggregate, an extension's operation named like a query operation a SQL target has in 8.0 (`ilike`, `fullTextMatches`, `fullTextRank`, `fullTextHeadline` and the `tsquery` parsers), an extension aggregate named like a query operation, a name every object has, two operations `fns` has no codec to choose between, two packages' operations with one name for one codec (including a target's operation attached by a trait the extension's codec carries), and two packages' aggregate overloads of one operation for one codec.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '(?<![\w$])(?:createOperationRegistry|createSqlOperationRegistry|createFunctions|createAggregateFunctions)\s*[<(]'
        - '\.queryOperations\.(?:entries|register)\('
        - 'export type QueryOperationTypes =[^;]*&'
---

# Query operations are kept by name and codec

## `query-operations-by-codec`

An extension still writes `queryOperations()` as one record keyed by name, and its `QueryOperationTypes` type the same way. What changes is how the records of several packages are combined, and the interfaces that expose the combined result.

| Before | After |
| --- | --- |
| `registry.register(name, descriptor)` (`@prisma/orm-framework/operations`, `@prisma/orm-family-sql/operations`) | `registry.register(name, descriptor, contributedBy)`, the id of the package that provides it |
| `registry.entries()`, a record keyed by name | `registry.settle(codecs)`, where `codecs` lists `{ codecId, traits }`; it returns `{ byCodecId, byName }`, and the SQL registry's `settle(codecs, targetId)`, which takes the id the target contributes under, also `fromExtensions` |
| `context.queryOperations.entries()[name]` | `context.queryOperations.byName.get(name)` (every operation with the name), or `context.queryOperations.byCodecId.get(codecId)?.get(name)` (the one for a codec) |
| `createFunctions(operations, inferer)` and `createAggregateFunctions(operations, inferer, aggregates)` with a record (`@prisma/orm-family-sql/builder/runtime`) | the same calls with `context.queryOperations`, or `createSqlOperationRegistry().settle([], targetId)` for none |
| `export type QueryOperationTypes = A<CodecTypes> & B<CodecTypes>` in an emitted `contract.d.ts` | `A<CodecTypes> \| B<CodecTypes>`: emit the contract again |

A type that reads a contract's query operations by key must see every package's record: `keyof` and an index read only the names every package shares. Use `QueryOperationNames<OT>` for the names, `QueryOperationsNamed<OT, Name>` for the operations of one name, one for each package that gives it, and `QueryOperationOverloads<Functions>` to join their functions as overloads, all from `@prisma/orm-family-sql/contract/types`.

Start-up and `prisma contract emit` now refuse the following with `CONTRACT.PACK_CONTRIBUTION_INVALID`. A clash names both packages; a refused name names the one package:

- An operation named `and`, `asc`, `avg`, `avgDecimal`, `buildAst`, `count`, `countBigInt`, `desc`, `eq`, `exists`, `fullTextHeadline`, `fullTextMatches`, `fullTextRank`, `gt`, `gte`, `ilike`, `in`, `isNotNull`, `isNull`, `like`, `lt`, `lte`, `max`, `min`, `ne`, `neq`, `notExists`, `notIn`, `or`, `phrasetoTsquery`, `plaintoTsquery`, `raw`, `returnType`, `sum`, `sumBigInt`, `toTsquery` or `websearchToTsquery`: the built-in functions and field methods, and the aggregates and query operations the SQL targets have in 8.0. These are `reservedQueryOperationNames` in `@prisma/orm-family-sql/operations`. Rename the operation; a prefix of the extension's own avoids every later clash.
- An operation with a name another extension, or the target in a later release, also gives an operation for one of the same codecs, including through a trait: if the PostgreSQL target later attaches an operation to every codec with the `textual` trait, an extension codec with that trait cannot have its own operation of that name. A prefix of the extension's own avoids this.
- A query operation named like a member every JavaScript object or promise has, such as `__proto__`, `constructor`, `toString`, `valueOf` or `then`.
- An aggregate operation with the name of a query operation, from another package or the extension itself: where a query aggregates, both are `fns.<name>`.
- An operation without `self` beside another operation of its name, or two operations of one name for list fields: `fns.<name>` has no codec to choose between them by.
- An aggregate overload whose operation another package also provides for one of the same input codecs, by an exact codec, a trait, or any input. Within one package an exact overload still shadows that package's own trait overload.

Separately, `orm()` refuses an aggregate operation named like a member every JavaScript object inherits or `then` (now added to that list, since a reducer named `then` would make every collection thenable) with `ORM.AGGREGATE_OPERATION_RESERVED`, when the ORM client is created.
