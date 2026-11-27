---
changes:
  - id: boolean-codec-type-takes-codec-types
    summary: |
      `BooleanCodecType` takes the contract's codec types, as `BooleanCodecType<CodecTypes>`; a use without type arguments no longer compiles.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\bBooleanCodecType\b(?!\s*[<,}])'
  - id: function-condition-takes-codec-types
    summary: |
      `FunctionCondition` and `WhereCallbackResult` from the ORM client take the contract's codec types; a use without type arguments no longer compiles.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\b(?:FunctionCondition|WhereCallbackResult)\b(?!\s*[<,}])'
  - id: condition-codec-on-mysql-and-sqlite
    summary: |
      On MySQL, MariaDB and SQLite a condition from `fns` is an expression of the target's boolean codec, and a selected condition reads as `true` or `false`.
---

# Conditions from `fns` carry the contract's boolean codec

## `boolean-codec-type-takes-codec-types`

`BooleanCodecType`, exported by `@prisma/orm-family-sql/builder/types` and `@prisma/orm-family-sql/relational-core/functions`, now takes the codec types of the contract and, optionally, a nullability. In code generic over a contract, pass the contract's codec types, such as `BooleanCodecType<ExtractCodecTypes<TContract>>` with `ExtractCodecTypes` from `@prisma/orm-family-sql/contract/types`; in a test against an emitted contract, pass its `CodecTypes`, as in `Expression<BooleanCodecType<CodecTypes>>`.

## `function-condition-takes-codec-types`

`FunctionCondition` and `WhereCallbackResult`, exported by `@prisma/orm-family-sql/orm-client`, take the contract's codec types the same way: `FunctionCondition<ExtractCodecTypes<TContract>>` and `WhereCallbackResult<ExtractCodecTypes<TContract>>`.

## `condition-codec-on-mysql-and-sqlite`

On MySQL, MariaDB and SQLite, a condition from `fns` is typed and built with the target's boolean codec, `mysql/boolean@1` on MySQL and MariaDB and `sqlite/boolean@1` on SQLite, where it was `pg/bool@1` on every target. An extension that runs on these targets and names `'pg/bool@1'` for a condition, in a type or in `fns.raw` with `.returns('pg/bool@1')`, names the target's boolean codec instead. A condition selected as a column on these targets now reads as `true` or `false`, where it read as `1` or `0`; tests that expect `1` or `0` expect booleans.
