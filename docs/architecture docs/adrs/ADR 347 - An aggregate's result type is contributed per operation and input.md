---
type: ADR
title: "An aggregate's result type is contributed per operation and input"
description: "Each SQL target or extension declares its aggregates and what they return for which input, and may add new ones such as `median`. `count`, and `sum` over fixed-width integers, return a `number` and fail outside the safe range instead of rounding. `countBigInt`, `sumBigInt` and `avgDecimal` are exact."
x-belongs-to: "/design/subjects/queries.md"
x-concerns:
  - "/design/subjects/extensions.md"
  - "/design/subjects/types-and-values.md"
---

# ADR 347 — An aggregate's result type is contributed per operation and input

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Queries](../../design/subjects/queries.md). <!-- recall -->

**Status:** Accepted

## Decision

What an aggregate returns is declared by the SQL target or extension that offers it (PostgreSQL, SQLite and MySQL each declare their own), as an `SqlAggregateDescriptor` on `types.aggregateDescriptors`, keyed by the operation's name and the input it accepts:

```ts
const sumOfInt4: SqlAggregateDescriptor = {
  operation: 'sum',
  input: { kind: 'codec', codecId: 'pg/int4@1' },
  output: { kind: 'codec', codecId: 'pg/int8number@1' },
  nullable: true,
};
```

- **One source for runtime and types.** The composed registry resolves `(operation, input codec)` to a result codec, its nullability and, optionally, a lowering hook. The contract's emitted `aggregateTypes` comes from the same descriptors, so the types a caller sees and the codec that decodes the result cannot disagree. Within one package an exact codec match wins over a trait match, then over an entry that accepts any input. Overloads of one operation from two packages that reach one codec fail composition (`CONTRACT.PACK_CONTRIBUTION_INVALID`), so a later exact overload cannot silently take a codec from another package's overload; so do two declarations of the same operation and input, and two trait matches that reach one codec.
- **The descriptor's `output` is the only source of the result codec.** A lowering hook builds an expression and has no way to name a codec.
- **Operation names are contributed, not fixed.** A component that declares `median` gets `median` on the SQL DSL, the ORM's `aggregate()` and `groupBy().aggregate()`, and the include reducers, with no change to those surfaces. A contributed name that would hide a collection member is refused ([ADR 342](<./ADR 342 - A name we add never hides or breaks a name a user or an extension chose.md>)). The AST's `AggregateFn` stays a closed set (`count`, `sum`, `avg`, `min`, `max`) that the renderers cover exhaustively; any other operation reaches SQL through its lowering hook and can be used only where its value leaves the database, not in `having`, ordering or comparisons.
- **Bare operations answer in the type a JavaScript developer expects; suffixed ones are exact.** `count`, and `sum` over a fixed-width integer, read as a `number`, and their codec raises `RUNTIME.DECODE_FAILED` outside ±(2^53 − 1) instead of rounding. `avg` over an integer reads as a `number`, rounded once from the exact mean. `countBigInt` and `sumBigInt` are exact, and `avgDecimal` reads the database's decimal mean without converting it to a JavaScript number. Over `Float` and `Decimal` columns bare operations stay in the column's own type, `sum` over an unbounded integer column stays a `bigint`, and `min` and `max` return the input's own type. A target may widen the result where its database does: on PostgreSQL, `avg` over `float4` reads as `float8`, and `min` and `max` over `varchar` read as `text`.

The [aggregate descriptor guide](../../reference/aggregate-descriptor-guide.md) has the full tables, the input matches, the lowering hooks and the empty-input values.

## Why

What an aggregate returns depends on the operation, the database and sometimes the input: `sum` over PostgreSQL's `int4` is an `int8`, over its `int8` a `numeric`, and over SQLite's integers an integer that only the bigint codec reads exactly. None of that follows from the input's codec, so a codec cannot declare it, and a fixed table in the ORM could not know a target or extension it has never seen.

Keeping the result codec on the descriptor, out of reach of the lowering hook, means a reader of the declaration knows how the value is decoded, whatever SQL the hook writes.

The split between bare and suffixed operations answers two groups of users at once. Most applications count rows and sum small integers, and a `bigint` from `count()` is a value `JSON.stringify` refuses. Applications that need every digit ask for it by name. A per-column choice of representation already exists for columns (`BigInt` and `BigInt(as: number)`), and is a different question from what one call returns.

Two lowering choices follow from exactness:

- `sumBigInt` over a 64-bit integer reads PostgreSQL's own `numeric` total through `pg/unboundedint@1` instead of casting it to `int8`, so it never overflows on PostgreSQL. On SQLite, the database's own `SUM` raises past 2^63.
- `avg` over integers casts the result to `float8`, not the input, so the exact mean is computed first and rounded once.

## Alternatives considered

- **Aggregate results declared on codec descriptors.** The result depends on the operation and the database as well as the input, and the empty-input value is a property of the operation (zero for `count`, one for a product), which a codec cannot know.
- **`number` results for every aggregate.** An `int8` total, a large count and an exact mean do not fit a JavaScript `number`.
- **Exact results everywhere.** Correct, but `count()` returning a `bigint` is hostile to ordinary use, so exactness is one name away rather than the default.
- **`sumDecimal`.** With `sumBigInt` exact at any size on PostgreSQL, and bare `sum` over a `Decimal` column already a decimal, it has nothing left to do, and SQLite has no decimal type to offer it with. It would be needed again only if `sumBigInt` cast its total to `int8`.
- **An open `AggregateFn` union in the AST.** Renderers would stop being exhaustive. Lowering hooks already express any operation with the function and cast nodes the AST has.
- **Operation names fixed by the framework, with targets supplying only the semantics.** Targets that offer the same operation agree on its name, as codecs already do, so a fixed list adds nothing and stops an extension from adding one.
