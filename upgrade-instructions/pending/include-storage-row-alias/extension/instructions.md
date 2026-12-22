---
changes:
  - id: include-expr-alias
    summary: |
      `IncludeExpr` (exported from `@prisma/orm-family-sql/orm-client`), the element type of the SQL ORM client's `CollectionState.includes`, has a new required property `alias`: the name the include's value has in a storage row. It is not always `relationName`, because a column of the table can have that name.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bIncludeExpr\b'
        - '\brelationName\b'
---

## `include-expr-alias`

This affects only code that builds an `IncludeExpr` by hand, or that reads an include's value from a storage row. An include built with `collection.include('<relation>')` has its `alias` already, so prefer that call and read `collection.state`.

- Where the code builds an `IncludeExpr`, add `alias`. It is at most 63 bytes, so shorten a longer relation name also when nothing else has it. Compared without case, it must differ from every column of the parent model's table, from the `alias` of every other include in the state, from the reserved name `__prisma_polymorphic_discriminator` and, when the parent model has variants stored in their own tables, from every `<variant table alias>__<column>` of those tables. Use the relation's name when it meets all of that, and otherwise a numbered form, such as `author_2`.
- Where the code finds an include's value in a storage row, or its projection in the compiled select, by `include.relationName`, use `include.alias`. Rows returned to the caller still have the value under `relationName`. Leave other uses of `relationName` as they are.

For a `posts` table that has a column named `author`:

```ts
// Before
const include: IncludeExpr = { relationName: 'author', /* … */ };
const value = storageRow[include.relationName];

// After
const include: IncludeExpr = { relationName: 'author', alias: 'author_2', /* … */ };
const value = storageRow[include.alias];
```
