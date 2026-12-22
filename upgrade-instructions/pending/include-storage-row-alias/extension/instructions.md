---
changes:
  - id: include-expr-alias
    summary: |
      `IncludeExpr`, the element type of the SQL ORM client's `CollectionState.includes`, has a new required property `alias`: the name the include's value has in a storage row. It is not always `relationName`, because a column of the table can have that name.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bIncludeExpr\b'
---

## `include-expr-alias`

This affects only code that builds an `IncludeExpr` by hand, or that reads an include's value from a storage row. An include built with `collection.include('<relation>')` has its `alias` already, so prefer that call and read `collection.state`.

- Where the code builds an `IncludeExpr`, add `alias`. Use the relation's name when no column of the parent model's table and no other include in the state has that name, compared without case. Otherwise use a name none of them has, such as `author_2`, of at most 63 bytes.
- Where the code finds an include's value in a storage row, or its projection in the compiled select, by `include.relationName`, use `include.alias`. Rows returned to the caller still have the value under `relationName`.
