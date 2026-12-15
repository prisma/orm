---
from: "8.0.0-rc.26"
to: "8.0.0-rc.27"
changes:
  - id: boolean-codec-type-takes-codec-types
    summary: |
      `BooleanCodecType` takes the contract's codec types, as `BooleanCodecType<CodecTypes>`; a use without type arguments no longer compiles.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '(?<!\b(?:import|export)\s+(?:type\s+)?\{[^}]*)\bBooleanCodecType\b(?!\s*<)'
  - id: function-condition-takes-codec-types
    summary: |
      `FunctionCondition` from the ORM client takes the contract's codec types; a use without type arguments no longer compiles.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '(?<!\b(?:import|export)\s+(?:type\s+)?\{[^}]*)\bFunctionCondition\b(?!\s*<)'
  - id: condition-codec-on-mysql-and-sqlite
    summary: |
      Only for an extension that runs on MySQL, MariaDB or SQLite: an extension that runs only on PostgreSQL changes nothing here. On those three targets a condition from `fns` is an expression of the target's boolean codec, and a selected condition reads as a boolean, or `null` when its value is NULL.
  - id: functions-builders-no-longer-published
    summary: |
      `createFunctions` and `createAggregateFunctions` are no longer published; a callback of the query builder receives the functions they built as its `fns` argument, and a callback of the ORM receives the ORM's functions, built from `createFunctions`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\bcreate(?:Aggregate)?Functions\b'
---

# Conditions from `fns` carry the contract's boolean codec

## `boolean-codec-type-takes-codec-types`

`BooleanCodecType`, exported by `@prisma/orm-family-sql/builder/types`, now takes the codec types of the contract and, optionally, a nullability. In code generic over a contract, pass the contract's codec types, such as `BooleanCodecType<ExtractCodecTypes<TContract>>` with `ExtractCodecTypes` from `@prisma/orm-family-sql/contract/types`; in a test against an emitted contract, pass its `CodecTypes`, as in `Expression<BooleanCodecType<CodecTypes>>`.

## `function-condition-takes-codec-types`

`FunctionCondition`, exported by `@prisma/orm-family-sql/orm-client`, takes the contract's codec types the same way: `FunctionCondition<ExtractCodecTypes<TContract>>`.

## `condition-codec-on-mysql-and-sqlite`

On MySQL, MariaDB and SQLite, a condition from `fns` is typed and built with the target's boolean codec, `mysql/boolean@1` on MySQL and MariaDB and `sqlite/boolean@1` on SQLite, where it was `pg/bool@1` on every target. An extension that runs on these targets and names `'pg/bool@1'` for a condition, in a type or in `fns.raw` with `.returns('pg/bool@1')`, names the target's boolean codec instead. A condition selected as a column on these targets now reads as `true` or `false`, or as `null` when one of its operands is nullable and its value is NULL. Before, it read as the text `'1'` or `'0'` on MySQL and MariaDB and as the number `1` or `0` on SQLite; code and tests that compare it with those values, or convert it with `Number(...)` or `Boolean(...)`, use the boolean instead. `Boolean('0')` is `true`, so such a conversion on MySQL and MariaDB was wrong before.

## `functions-builders-no-longer-published`

`@prisma/orm-family-sql/builder/runtime` no longer exports `createFunctions` and `createAggregateFunctions`, and no other published path exports them. They built the functions that a callback of the query builder receives as its `fns` argument, and the ORM builds the `fns` of its callbacks from `createFunctions`, so code that called them takes `fns` from such a callback instead:

```ts
// The query builder: the second argument of an expression callback, such as where, select, a join's on, orderBy, groupBy, having or the set of an update.
db.sql.public.user.select('id').where((f, fns) => fns.eq(f.id, 1));
// The ORM: the fns member of the second argument of a where or orderBy callback.
db.orm.public.User.where((user, { fns }) => fns.eq(user.id, 1));
```

Code that called them to build a condition outside a query, such as in a test, builds a query with the query builder instead and reads the condition from the plan's syntax tree, such as the `where` of `db.sql.public.user.select('id').where((f, fns) => fns.eq(f.id, 1)).build().ast` after checking that its `kind` is `'select'`. That is a syntax-tree node, not the expression `createFunctions` returned.
