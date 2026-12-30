---
changes:
  - id: required-capabilities-beside-schema-takes-the-path
    summary: |
      `requiredCapabilitiesBesideSchemaFor` from `@prisma/orm-family-sql/contract` takes the schema's contract path as its second argument, where it took the phrase naming where the list is. The argument is a string in both releases, so the compiler does not report it; the refusals would name the place twice.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\brequiredCapabilitiesBesideSchemaFor\s*\('
  - id: index-constraint-fields-hold-sorted-columns
    summary: |
      The `fields` of an `IndexConstraint` from `@prisma/orm-family-sql/contract-ts/contract-builder` can hold a column written with `sort(...)`, as `{ field, direction?, nulls? }`, beside a field name. Its first type parameter is the tuple of those fields, `readonly IndexField[]`, where it was a tuple of field names.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\bIndexConstraint\b'
  - id: subjects-of-calls-takes-moved-variants
    summary: |
      `subjectsOfCalls` from `@prisma/orm-family-sql/family/control` requires `movedVariants` in its context: the variants that gain or lose a table of their own in the plan.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bsubjectsOfCalls\s*\('
  - id: upsert-refuses-another-unique-index
    summary: |
      On MySQL and MariaDB, `upsert()` in the SQL ORM client is refused with `ORM.CAPABILITY_MISSING` when the `create` values can also collide on another unique index of the table, as it already was for another unique constraint or primary key. These databases apply the update to a row that collides on any unique key, so such a call could update a row `conflictOn` does not name.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.upsert\s*(?:\?\.)?\('
  - id: index-type-without-column-order
    summary: |
      `prisma contract emit` refuses a `sort(...)` column on an index whose type has no column order, such as `gin`, `gist` or `hash`, with `CONTRACT.INDEX_INVALID`. PostgreSQL refused to create such an index before.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@index\([^\n]*\bsort\([^\n]*\btype\s*:\s*"(?!btree")'
        - '@@index\([^\n]*\btype\s*:\s*"(?!btree")[^\n]*\bsort\('
  - id: comparison-methods-takes-the-contract
    summary: |
      The fifth type parameter of `ComparisonMethods` from `@prisma/orm-family-sql/orm-client` is the contract, where it was the codec id of the condition its methods return. A codec id such as `'pg/bool@1'` there no longer compiles. The type describes the ORM client's own fields and was never meant to be written by hand: write the field's type, `CodecField`, instead.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\bComparisonMethods\b'
---

## `required-capabilities-beside-schema-takes-the-path`

Replace the phrase with the path: `` `beside the contract path '${path}' in the config` `` becomes `path`. `besideTheContractPath(path)`, from the same entry, gives the phrase where other code needs it.

## `index-constraint-fields-hold-sorted-columns`

Where code reads an index constraint's `fields` as names, read each with `typeof field === 'string' ? field : field.field`. A type written with a tuple of names, such as `IndexConstraint<readonly ['a', 'b']>`, stays correct.

## `subjects-of-calls-takes-moved-variants`

Pass `movedVariants` beside `removedVariants`. A planner that never moves a variant between its base's table and a table of its own passes `[]`.

## `upsert-refuses-another-unique-index`

MySQL and MariaDB only. The error names the other key. Where a call is refused, find the row by its conflict fields and write it in a transaction, so that only that row can be updated:

```ts
await db.transaction(async (tx) => {
  const updated = await tx.orm.User.where({ email }).updateFirst(update);
  if (updated === null) await tx.orm.User.create({ ...create, email });
});
```

`updateFirst` returns `null` when no row matches. A `create` that collides on the other key now fails with a unique constraint error and changes nothing, as does one of two calls that create the same row at the same time: run that one again. A call whose `create` leaves out an auto-increment key is not refused for that key.

## `index-type-without-column-order`

Remove the `sort(...)` and write the plain field, or leave out `type:` if a B-tree index is meant, which keeps the order. The error names the index and the column. No database has the index as it was written, so nothing changes in a database that Prisma migrated.

## `comparison-methods-takes-the-contract`

`ComparisonMethods` is exported because other types use it. It was never meant to be written by hand. Where code uses it to type a field that a function takes, write `CodecField<Contract, CodecId, Nullable>`: the contract's type, the field's codec id, and `true` when the field is nullable. It has the same comparison methods, and a field of any model with that codec fits it.

```ts
import type { CodecField } from '@prisma/orm-family-sql/orm-client';

// before: (views: ComparisonMethods<number, 'equality' | 'order', 'pg/int4@1', never, 'pg/bool@1', false>) => views.gt(100)
const isPopular = (views: CodecField<Contract, 'pg/int4@1'>) => views.gt(100);

collection.where((p) => isPopular(p.views));
```

Leave the function's return type to inference. In code generic over the contract, `CodecField` has no comparison methods, because TypeScript does not know the codec's traits there: type the parameter by the method the function calls, as in `<R>(views: { gt(value: number): R }) => views.gt(100)`.
