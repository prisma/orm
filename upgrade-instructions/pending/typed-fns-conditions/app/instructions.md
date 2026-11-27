---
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
      `FunctionCondition` and `WhereCallbackResult` from the ORM client take the contract's codec types; a use without type arguments no longer compiles.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '(?<!\b(?:import|export)\s+(?:type\s+)?\{[^}]*)\b(?:FunctionCondition|WhereCallbackResult)\b(?!\s*<)'
  - id: condition-codec-on-mysql-and-sqlite
    summary: |
      On MySQL, MariaDB and SQLite a condition from `fns` is an expression of the target's boolean codec, `mysql/boolean@1` or `sqlite/boolean@1`, not `pg/bool@1`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - 'pg\/bool@1'
  - id: projected-condition-reads-as-boolean
    summary: |
      On MySQL, MariaDB and SQLite a condition selected as a column reads as a boolean, or `null` when its value is NULL, where it read as the text `'1'` or `'0'` on MySQL and MariaDB and as the number `1` or `0` on SQLite; on every target its row type is `boolean` without `null` when no operand is nullable.
---

# Conditions from `fns` carry the contract's boolean codec

## `boolean-codec-type-takes-codec-types`

`BooleanCodecType`, exported by `@prisma/orm-family-sql/builder/types` and `@prisma/orm-family-sql/relational-core/functions`, now takes the contract's codec types and, optionally, a nullability. Pass the `CodecTypes` of the contract's `contract.d.ts`:

```ts
import type { CodecTypes } from './prisma/contract';

expectTypeOf(condition).toExtend<Expression<BooleanCodecType<CodecTypes>>>();
```

## `function-condition-takes-codec-types`

`FunctionCondition` and `WhereCallbackResult`, exported by `@prisma/orm-family-sql/orm-client`, take the contract's codec types the same way: `FunctionCondition<CodecTypes>` and `WhereCallbackResult<CodecTypes>`. `FunctionCondition` also takes a nullability as a second argument.

## `condition-codec-on-mysql-and-sqlite`

On MySQL, MariaDB and SQLite, a condition such as `fns.eq(...)` or `fns.and(...)` is typed with the target's boolean codec: `mysql/boolean@1` on MySQL and MariaDB, `sqlite/boolean@1` on SQLite. Where code on these targets names `'pg/bool@1'` for a condition, replace it with the target's id. This covers a type annotation such as `Expression<{ codecId: 'pg/bool@1'; nullable: boolean }>`, and `fns.raw` with `.returns('pg/bool@1')` used as the result of `where` or as an operand of `fns.and` or `fns.or`. A boolean column is now accepted wherever a condition is, so a `fns.raw` that only wrapped a boolean column can be replaced by the column. Leave `pg/bool@1` on Postgres as it is.

## `projected-condition-reads-as-boolean`

On MySQL, MariaDB and SQLite, a condition selected as a column, such as `select('isAdmin', (f, fns) => fns.eq(f.role, 'ADMIN'))`, now reads as `true` or `false`, or as `null` when one of its operands is nullable and its value is NULL. Before, it read as the text `'1'` or `'0'` on MySQL and MariaDB, and as the number `1` or `0` on SQLite. Find the code that reads such a value and use it as a boolean:

- On MySQL and MariaDB, look for comparisons with `'1'` or `'0'`, such as `row.isAdmin === '1'`, and conversions such as `Number(row.isAdmin)`. `Boolean(row.isAdmin)` was `true` for `'0'` as well, so code that used it was wrong before and is right now.
- On SQLite, look for comparisons with `1` or `0`, such as `row.isAdmin === 1`, and conversions such as `Boolean(row.isAdmin)` or `Number(row.isAdmin)`.

On Postgres the value does not change.

On every target, the row type of a selected condition is `boolean` without `null` when none of its operands is nullable. A type annotation that spells `boolean | null` for such a column still compiles; narrow it to `boolean` where the code no longer needs to handle `null`.
