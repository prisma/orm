---
from: "8.0.0-rc.26"
to: "8.0.0-rc.27"
changes:
  - id: app-snapshot-gets-emitted-profile
    summary: |
      `prisma contract emit` now gives the snapshot of the emitted contract (`migrations/snapshots/<hash>/`, under the emitted storage hash) the emitted contract's required capabilities and profile hash when it holds others, and reports the snapshot it rewrote. In 8.0.0-rc.26 that snapshot kept the capabilities it was planned with, so a database that `prisma db migrate --to <ref>` created from it, as every Composer deploy does, failed `prisma db verify` with `CONTRACT.SIGNATURE_MISMATCH` ("signed for other capabilities"). Run `prisma contract emit` once and commit the snapshot it rewrites; sign each database created since the upgrade to 8.0.0-rc.26 with `prisma db sign --no-advance-ref`.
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
      Only for a MySQL, MariaDB or SQLite project: a PostgreSQL project changes nothing here, although the detection matches `pg/bool@1` in many of its files, such as the `contract.d.ts` of a contract with a boolean field, and its snapshots. On MySQL, MariaDB and SQLite a condition from `fns` is an expression of the target's boolean codec, `mysql/boolean@1` or `sqlite/boolean@1`, not `pg/bool@1`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - 'pg\/bool@1'
  - id: projected-condition-reads-as-boolean
    summary: |
      On MySQL, MariaDB and SQLite a condition selected as a column reads as a boolean, or `null` when its value is NULL, where it read as the text `'1'` or `'0'` on MySQL and MariaDB and as the number `1` or `0` on SQLite; on every target its row type is `boolean` without `null` when no operand is nullable.
  - id: functions-builders-no-longer-published
    summary: |
      `createFunctions` and `createAggregateFunctions` are no longer published; a callback of the query builder receives the functions they built as its `fns` argument, and a callback of the ORM receives the ORM's functions, built from `createFunctions`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\bcreate(?:Aggregate)?Functions\b'
---

# The snapshot of the emitted contract gets its capabilities

## `app-snapshot-gets-emitted-profile`

`db migrate --to <ref>` signs the database with the profile hash of the ref's contract snapshot, in `migrations/snapshots/<hash>/`. The profile hash covers the capabilities the contract requires. 8.0.0-rc.26 added `conn.interactiveTransactions` to the capabilities a PostgreSQL contract requires, which changed the emitted profile hash but not the storage hash, so the snapshot of the current contract kept the old list and the old profile hash. A database that `db migrate --to <ref>` created from that snapshot was signed with the old profile hash, and `db verify` failed with `CONTRACT.SIGNATURE_MISMATCH`: "The database is signed for other capabilities". `db migrate` without `--to`, or with `--to @contract`, was not affected.

`contract emit` now updates the `requiredCapabilities` and `profileHash` in that snapshot's `contract.json` when they differ from the emitted contract's, changes nothing else in it, and writes the snapshot's `contract.d.ts` again from it. Its output names the snapshot, and its `--json` output has it under `rewrittenSnapshot`. The Vite plugin's emit does not update the snapshot; run `prisma contract emit`.

1. Run `prisma contract emit` in each Prisma project folder. If the output reports an updated snapshot, commit the files under `migrations/snapshots/` that it changed. If it reports none, it changed no snapshot file, and there is nothing to commit for this step.
2. This step is only for an application that was on 8.0.0-rc.26 and created databases on it. List each database that `prisma db migrate --to <ref>` or a Composer deploy created after the upgrade to 8.0.0-rc.26: new environments, preview and pull request databases, and demo databases. Run `prisma db verify --db <url>` against each. A database that fails with `CONTRACT.SIGNATURE_MISMATCH` and "The database is signed for other capabilities" was signed with the old profile hash. Sign it again with the emitted contract:

   ```bash
   prisma db sign --db <url> --no-advance-ref
   ```

   `db sign` checks the database's schema against the emitted contract before it signs, so run it only once the database is at the contract you emitted. If it refuses because the database's change policy allows only migrations, add `--force`; the schema is still checked and the policies are kept.

# Conditions from `fns` carry the contract's boolean codec

## `boolean-codec-type-takes-codec-types`

`BooleanCodecType`, exported by `@prisma/orm-family-sql/builder/types`, now takes the contract's codec types and, optionally, a nullability. Pass the `CodecTypes` of the contract's `contract.d.ts`:

```ts
import type { CodecTypes } from './prisma/contract';

expectTypeOf(condition).toExtend<Expression<BooleanCodecType<CodecTypes>>>();
```

## `function-condition-takes-codec-types`

`FunctionCondition`, exported by `@prisma/orm-family-sql/orm-client`, takes the contract's codec types the same way: `FunctionCondition<CodecTypes>`. It also takes a nullability as a second argument.

## `condition-codec-on-mysql-and-sqlite`

This change is only for a MySQL, MariaDB or SQLite project. On PostgreSQL, leave every `pg/bool@1` as it is, even in the files the detection lists.

On MySQL, MariaDB and SQLite, a condition such as `fns.eq(...)` or `fns.and(...)` is typed with the target's boolean codec: `mysql/boolean@1` on MySQL and MariaDB, `sqlite/boolean@1` on SQLite. Where code on these targets names `'pg/bool@1'` for a condition, replace it with the target's boolean codec id, `'mysql/boolean@1'` or `'sqlite/boolean@1'`. This covers a type annotation such as `Expression<{ codecId: 'pg/bool@1'; nullable: boolean }>`, and `fns.raw` with `.returns('pg/bool@1')` used as the result of `where` or as an operand of `fns.and` or `fns.or`. A boolean column is now accepted wherever a condition is, so a `fns.raw` that only wrapped a boolean column can be replaced by the column.

## `projected-condition-reads-as-boolean`

On MySQL, MariaDB and SQLite, a condition selected as a column, such as `select('isAdmin', (f, fns) => fns.eq(f.role, 'ADMIN'))`, now reads as `true` or `false`, or as `null` when one of its operands is nullable and its value is NULL. Before, it read as the text `'1'` or `'0'` on MySQL and MariaDB, and as the number `1` or `0` on SQLite. Find the code that reads such a value and use it as a boolean:

- On MySQL and MariaDB, look for comparisons with `'1'` or `'0'`, such as `row.isAdmin === '1'`, and conversions such as `Number(row.isAdmin)`. `Boolean(row.isAdmin)` was `true` for `'0'` as well, so code that used it was wrong before and is right now.
- On SQLite, look for comparisons with `1` or `0`, such as `row.isAdmin === 1`, and conversions such as `Boolean(row.isAdmin)` or `Number(row.isAdmin)`.

On Postgres the value does not change.

On every target, the row type of a selected condition is `boolean` without `null` when none of its operands is nullable. A type annotation that spells `boolean | null` for such a column still compiles; narrow it to `boolean` where the code no longer needs to handle `null`.

## `functions-builders-no-longer-published`

`@prisma/orm-family-sql/builder/runtime` no longer exports `createFunctions` and `createAggregateFunctions`, and no other published path exports them. They built the functions that a callback of the query builder receives as its `fns` argument, and the ORM builds the `fns` of its callbacks from `createFunctions`, so code that called them takes `fns` from such a callback instead:

```ts
// The query builder: the second argument of an expression callback, such as where, select, a join's on, orderBy, groupBy, having or the set of an update.
db.sql.public.user.select('id').where((f, fns) => fns.eq(f.id, 1));
// The ORM: the fns member of the second argument of a where or orderBy callback.
db.orm.public.User.where((user, { fns }) => fns.eq(user.id, 1));
```

Code that called them to build a condition outside a query, such as in a test, builds a query with the query builder instead and reads the condition from the plan's syntax tree, such as the `where` of `db.sql.public.user.select('id').where((f, fns) => fns.eq(f.id, 1)).build().ast` after checking that its `kind` is `'select'`. That is a syntax-tree node, not the expression `createFunctions` returned.
