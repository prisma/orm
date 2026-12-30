---
changes:
  - id: write-with-an-empty-filter-is-refused
    summary: |
      In the SQL ORM client, `updateAll`, `updateAndCount`, `deleteAll`, `deleteAndCount`, `updateFirst` and `deleteFirst` throw `ORM.WHERE_MISSING` before anything is sent when the collection's filter has no condition, such as after `where({})`, a filter object built from data that came out empty, or `variant(...)` alone. They used to change every row. To change every row on purpose, write `where(all())`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:updateAll|updateAndCount|deleteAll|deleteAndCount|updateFirst|deleteFirst)\s*(?:\?\.)?\('
        - '\[[''"](?:updateAll|updateAndCount|deleteAll|deleteAndCount|updateFirst|deleteFirst)[''"]\]'
  - id: variant-is-not-a-filter
    summary: |
      In the SQL ORM client, `variant(...)` no longer marks the collection as filtered in the types, so `updateAll`, `updateAndCount`, `deleteAll`, `deleteAndCount`, `updateFirst` and `deleteFirst` straight after it are a compile error. Write `variant(...).where(...)`, or `variant(...).where(all())` for every row of the variant.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\.variant\s*\('
  - id: nested-missing-where-code
    summary: |
      A nested `updateFirst` or `deleteFirst` on a to-many relation without a `where` that filters throws `ORM.WHERE_MISSING`, where it threw `ORM.ARGUMENT_INVALID` with `problem: 'missing-where'`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - 'missing-where'
  - id: collection-state-where-called
    summary: |
      `CollectionState` of the SQL ORM client has a required property `whereCalled`, which is `true` once `where` was called, also when it added no condition.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bCollectionState\b'
        - '\bemptyState\b'
---

## `write-with-an-empty-filter-is-refused`

In every file matched by `detection` in an extension, its example projects or its test projects, look at the writes of the SQL ORM client. `detection` also matches the MongoDB ORM, which the `mongo-undefined-filters` instructions cover, and the query builders, whose `update()` and `delete()` are not these methods.

For each write, follow its collection back to the `where` calls that filter it. The write is now refused when none of them adds a condition:

- **`where({})`, or a filter object built at run time that can be empty**, such as one assembled from a request's query string. Decide what an empty filter should do. If it should change nothing, stop before the write when the filter is empty. If it should change every row, write `where(all())`, with `all` from the ORM client, in place of the empty filter.
- **A `where` callback that returns `and(...conditions)` of a list that can be empty.** The same choice applies.
- **`variant(...)` with no `where`**, such as `db.orm.public.Task.variant('bug').deleteAll()`, which is now a compile error too (see `variant-is-not-a-filter`); in plain JavaScript or past a cast it is refused when it runs. A variant names a kind of row and is not a filter. To change every row of the variant, write `.variant('bug').where(all()).deleteAll()`.
- **A call that got past the compile error with a cast**, such as `(db.orm.public.Session as any).deleteAll()`. Write `where(all())` and remove the cast.

Do not add `where(all())` only to make the error go away: check first that the code is meant to change every row.

`where({ tenantId }).where({})` still runs, because the first `where` adds a condition.

**Nested writes.** In a relation callback of `create` or `updateFirst`, `posts.updateAll(data)` and `posts.deleteAll()` without a `where` still change every row related to the record. After a `where` with no conditions, such as `posts.where(filter).deleteAll()` with an empty `filter`, they are refused. Where every related row was meant, leave the `where` out: `Object.keys(filter).length > 0 ? posts.where(filter).deleteAll() : posts.deleteAll()`.

## `variant-is-not-a-filter`

The compiler reports a write whose collection is filtered only by `variant(...)`, such as `db.orm.public.Task.variant('bug').deleteAll()`, with an error that names `CallWhereFirstOrPassAllToWhereForEveryRow`. A variant names a kind of row; it is not a filter. Such a write used to change every row of the variant, and is now refused when it runs too (see `write-with-an-empty-filter-is-refused`). Decide what was meant: add the `where` that names the rows, or write `.variant('bug').where(all())` when every row of the variant is meant. A function typed to take `Filtered<…>` no longer accepts a collection after `variant(...)` alone, for the same reason. `where(...).variant(...)` keeps the filter, and writes after it compile as before. A nested write's `variant(...)` in a relation callback is unchanged: `tasks.variant('bug').deleteAll()` there still changes every related row of the variant.

## `nested-missing-where-code`

Where code catches the error of a nested `updateFirst` or `deleteFirst` on a to-many relation that has no `where`, test `error.code === 'ORM.WHERE_MISSING'` in place of `error.code === 'ORM.ARGUMENT_INVALID'` with `error.meta.problem === 'missing-where'`. The error's `meta` is now `{ model, method, relation }`, where it was `{ kind, relation, problem }`.

## `collection-state-where-called`

Code that builds a `CollectionState` itself, in place of spreading `emptyState(...)` or a collection's `state`, sets `whereCalled`: `true` when the state stands for a collection after `where`, otherwise `false`. A nested `updateAll` or `deleteAll` whose state has `whereCalled: true` and no condition is refused, as `where({}).deleteAll()` is. Code that only reads the state is unchanged.
