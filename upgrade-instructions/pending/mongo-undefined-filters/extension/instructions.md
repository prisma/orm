---
changes:
  - id: mongo-undefined-filter-value-is-refused
    summary: |
      The MongoDB ORM's `where` refuses a filter value that is `undefined`, with `ORM.ARGUMENT_INVALID`, where it used to leave the field out or, in a filter expression, send it as `null`. It refuses a key of an embedded document and an item of a list too, and `where({ field })` with a value that may be `undefined` no longer compiles.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.where\s*(?:\?\.)?\('
        - 'MongoFieldFilter\.'
  - id: mongo-write-with-an-empty-filter-is-refused
    summary: |
      The MongoDB ORM's `updateAll`, `updateAndCount`, `deleteAll`, `deleteAndCount`, `updateFirst`, `deleteFirst` and `upsert` throw `ORM.WHERE_MISSING` when the collection has no condition, such as after `where({})` or `variant(...)` alone. `where(all())` lets the four bulk writes change every document.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:updateAll|updateAndCount|deleteAll|deleteAndCount|updateFirst|deleteFirst|upsert)\s*(?:\?\.)?\('
  - id: mongo-collection-state-fields
    summary: |
      The MongoDB ORM's `MongoCollectionState` has the required properties `variantFilter` and `whereAll`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bMongoCollectionState\b'
        - '\bemptyCollectionState\b'
  - id: mongo-prepared-parameter-undefined
    summary: |
      Running a MongoDB prepared statement with a declared parameter set to `undefined` throws `RUNTIME.PREPARE_MISSING_PARAM` with `meta.problem: 'undefined-param-value'`; the parameter's name moved from `details.name` to `meta.name`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - 'PREPARE_MISSING_PARAM'
---

## `mongo-undefined-filter-value-is-refused`

In every file matched by `detection` in an extension, its example projects or its test projects, look at the `where` calls of the MongoDB ORM. For each value that may be `undefined`: check a required value before the query; write an optional filter as `.with((q) => value !== undefined && q.where({ field: value }))`; pass `null` to match documents that have no value. A filter expression such as `MongoFieldFilter.eq(path, value)` is refused when `value` holds `undefined` anywhere, for every operator, because the driver would send it as `null`, which also matches documents that do not have the field. Remove `undefined` items from a list before the call. A value compared with a scalar field, such as a `Json` value, is checked at its top level and in the items of a list only.

## `mongo-write-with-an-empty-filter-is-refused`

For each write, make sure the collection has a condition beyond `variant(...)`. Where every document is meant, write `where(all())`, with `all` from `@prisma/orm-mongo/orm`, before `updateAll`, `updateAndCount`, `deleteAll` or `deleteAndCount`. `updateFirst`, `deleteFirst` and `upsert` need a condition that names the document. Check first that the code is meant to change every document.

## `mongo-collection-state-fields`

Code that builds a `MongoCollectionState` itself, in place of spreading `emptyCollectionState()`, sets `variantFilter` (the condition `variant()` added, or `undefined`) and `whereAll` (`true` after `where(all())`, otherwise `false`). Code that only reads the state is unchanged.

## `mongo-prepared-parameter-undefined`

Pass `null`, not `undefined`, for a parameter with no value to write; for an optional filter, prepare a second statement without the parameter. Code that reads `error.details.name` from `RUNTIME.PREPARE_MISSING_PARAM` reads `error.meta.name`.
